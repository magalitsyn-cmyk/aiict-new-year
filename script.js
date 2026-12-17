"use strict";

const { YEAR, DM, SN, WEEKS, DAYS, VOTE_RESULTS_DAY, LETTERS_OPEN_DAY, KIDS_DAY, KIDS_REVEAL_TIME, QUIZ_DAY, QUIZ_END_TIME, KINO_DAY, KINO_END_TIME, KOMPL_DAY,
  OSCAR_DAY, OSCAR_RESULTS_DAY, OSCAR_NOMS, DARTS_DAY, DARTS_THROWS, DARTS_MAX,
  FEAST_DAY, FEAST_LOCK, FEAST_CATS, FEAST_BUY_CATS,
  RHYME_DAY, RHYME_OPEN_DAY, RHYME_GAP, BOARD_DAY, BOARD_RESULTS_DAY, DAY_MOVES_V, moveJoined,
  ALBUM_RESULTS } = window.AIICT;
// Адрес API задаётся в config.js при деплое; без него работает только календарь
const API = window.AIICT_API || "";

/* ===== Утилиты ===== */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const WD_FULL = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
const dateOf = (day) => new Date(YEAR, 11, day.d);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const plural = (n, [one, few, many]) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};
const initials = (u) => ((u.last || "")[0] || "") + ((u.first || "")[0] || "");

const store = {
  get(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* хранилище недоступно */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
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
const stateOf = (day) => {
  const t = dateOf(day).getTime();
  return t === TODAY.getTime() ? "today" : t < TODAY.getTime() ? "past" : "future";
};
const LINKS = { quiz: "🌍 Пройти викторину", kino: "🎬 Пройти кино-викторину", vote: "🗳️ Голосовать", mail: "✉️ Написать письмо", playlist: "🎶 Добавить песню", photos: "📸 Фотоальбом и голосование", kids: "👶 Угадать, кто это", trees: "🎄 Альбом ёлок", flakes: "❄️ Снежинки и голосование", kompl: "💌 Тянуть жребий", oscar: "🏅 Голосовать за «Оскар»", darts: "🎯 Таблица турнира", board: "🏆 Приклеить стикер", rhyme: "📜 Написать строку", feast: "🥗 Новогодний стол" };
const linkBtn = (day, cls = "btn link-btn") => (!day.link || !API ? ""
  : day.link === "mail" ? `<span class="mail-btn" data-mail-btn="${cls}">${mailBtnHtml(cls)}</span>` : `<a class="${cls}" href="#${day.link}">${LINKS[day.link]}</a>`);
// Письма Деду Морозу на карточке дня: пока ответа нет — «Ожидаю ответа», есть ответ — «Прочитать ответ»
function mailBtnHtml(cls) {
  const mine = mailState?.mine || [];
  if (mailState?.open) return `<a class="${cls}" href="#mail">📬 Открыть ящик</a>`;
  if (mine.some((l) => l.reply)) return `<a class="${cls}" href="#mail" data-mail-go="reply">📖 Прочитать ответ</a>`;
  if (mine.length) return `<a class="${cls}" href="#mail" data-mail-go="form">✉️ Написать ещё письмо</a>`;
  return `<a class="${cls}" href="#mail">${LINKS.mail}</a>`;
}
function mailStatusText() {
  const mine = mailState?.mine || [];
  if (!mine.length || mailState.open) return "";
  const wait = mine.filter((l) => l.pending).length, got = mine.length - wait;
  if (wait) return `⏳ Ожидаю ответа от Деда Мороза${mine.length > 1 ? ` · писем ${mine.length}, ответов ${got}` : ""}`;
  return `🎅 Дед Мороз ответил${mine.length > 1 ? ` на все ${mine.length} ${plural(mine.length, ["письмо", "письма", "писем"])}` : ""}!`;
}
const mailStatusHtml = (day) => (day.link === "mail" && API ? `<p class="s-mail" data-mail-status ${mailStatusText() ? "" : "hidden"}>${esc(mailStatusText())}</p>` : "");
function renderMailLinks() {
  $$("[data-mail-btn]").forEach((el) => { el.innerHTML = mailBtnHtml(el.dataset.mailBtn); });
  $$("[data-mail-status]").forEach((el) => { const t = mailStatusText(); el.textContent = t; el.hidden = !t; });
}
// Куда прокрутить ящик после перехода с карточки дня: к ответу или к форме нового письма
let mailFocus = null;
document.addEventListener("click", (e) => { const a = e.target.closest("[data-mail-go]"); if (a) mailFocus = a.dataset.mailGo; });

/* ===== Сессия и API ===== */
let session = store.get("aiict-session", null); // { token, user }
// События сдвигались по датам — один раз переносим сохранённые отметки «Буду участвовать» на новые дни
if (store.get("aiict-joined-v", 1) !== DAY_MOVES_V) {
  store.set("aiict-joined", moveJoined(store.get("aiict-joined", [])));
  if (session?.user) { session.user.joined = moveJoined(session.user.joined); store.set("aiict-session", session); }
  store.set("aiict-joined-v", DAY_MOVES_V);
}
let joined = new Set(session?.user?.joined || store.get("aiict-joined", []));

class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
async function api(action, data = {}) {
  let res;
  try {
    // text/plain — «простой» запрос без CORS-preflight
    res = await fetch(API, { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ action, token: session?.token, ...data }) });
  } catch {
    throw new ApiError("Нет связи с сервером. Проверьте интернет", 0);
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && session && !["login", "register", "passkey.login"].includes(action)) signOut(true);
    throw new ApiError(j.error || "Ошибка сервера", res.status);
  }
  return j;
}
function saveSession() { session ? store.set("aiict-session", session) : store.del("aiict-session"); }

/* ===== Вход и регистрация ===== */
let authMode = "login";
const AUTH_HINTS = {
  login: "Введите свой PIN-код — он работает на любом телефоне и компьютере.",
  register: "Укажите настоящие фамилию и имя: по ним вас узнают коллеги в чате и при голосовании. Придумайте PIN-код из 6 цифр — дальше вы будете входить только по нему или по биометрии. Аккаунт заработает, когда заявку одобрит администратор.",
};
function setAuthMode(m) {
  authMode = m;
  $$(".seg button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === m)));
  $(".auth").classList.toggle("is-register", m === "register");
  $("#authSubmit").textContent = m === "login" ? "Войти" : "Зарегистрироваться";
  $("#authHint").textContent = AUTH_HINTS[m];
  $("#pinNote").textContent = m === "login" ? "" : "(6 цифр)";
  $('#authForm [name="pin"]').autocomplete = m === "login" ? "current-password" : "new-password";
  $("#authError").textContent = "";
  $("#authOk").textContent = "";
}
function showAuth(message) {
  setAuthMode("login");
  if (message) $("#authError").textContent = message;
  $("#auth").hidden = false;
  document.body.classList.add("locked");
  bioAvailable().then((ok) => { $("#bioLogin").hidden = !ok; $("#bioOr").hidden = !ok; });
}
$$(".seg button").forEach((b) => b.addEventListener("click", () => setAuthMode(b.dataset.mode)));

// Общая часть после успешного входа (по PIN-коду или биометрии)
function finishLogin(s) {
  session = s;
  saveSession();
  // Отметки «участвую», сделанные до входа, переносим в профиль
  const merged = new Set([...session.user.joined, ...joined]);
  if (merged.size !== session.user.joined.length) {
    session.user.joined = [...merged];
    saveSession();
    api("setJoined", { joined: session.user.joined }).catch(() => {});
  }
  joined = merged;
  $("#authForm").reset();
  authMode = "login"; // следующий вход — по PIN-коду или биометрии
  $("#auth").hidden = true;
  document.body.classList.remove("locked");
  afterLogin();
}

$("#authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const last = f.last.value.trim(), first = f.first.value.trim(), pin = f.pin.value.trim();
  const err = $("#authError");
  const reg = authMode === "register";
  if (reg && !last) return (err.textContent = "Укажите фамилию"), f.last.focus();
  if (reg && !first) return (err.textContent = "Укажите имя"), f.first.focus();
  if (reg && !/^\d{6}$/.test(pin)) return (err.textContent = "PIN-код — ровно 6 цифр"), f.pin.focus();
  if (!reg && !/^\d{4,6}$/.test(pin)) return (err.textContent = "Введите PIN-код"), f.pin.focus();
  if (reg && pin !== f.pin2.value.trim()) return (err.textContent = "PIN-коды не совпадают"), f.pin2.focus();
  err.textContent = "";
  $("#authOk").textContent = "";
  const btn = $("#authSubmit");
  btn.disabled = true;
  try {
    const res = await api(authMode, reg ? { last, first, pin } : { pin });
    if (res.pending) {
      f.reset();
      setAuthMode("login");
      $("#authOk").textContent = `Заявка на регистрацию (${res.name}) отправлена администратору. Когда её одобрят, войдите по своему PIN-коду.`;
      return;
    }
    finishLogin(res);
    const saved = store.get("aiict-passkey", null);
    // С временным PIN сначала смена PIN, биометрию предложим после неё
    if (!session.user.mustChange && (!saved || saved.uid !== session.user.id)) offerBiometrics();
  } catch (x) {
    err.textContent = x.message;
    if (x.status === 409 && reg) setTimeout(() => { setAuthMode("login"); err.textContent = x.message; }, 0);
  } finally {
    btn.disabled = false;
  }
});

/* ===== Биометрия (WebAuthn / passkeys) ===== */
const bytesToB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let bioCheck;
function bioAvailable() {
  if (!API || !window.PublicKeyCredential || !PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) return Promise.resolve(false);
  bioCheck ??= PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
  return bioCheck;
}
const bioCancelled = (x) => x && (x.name === "NotAllowedError" || x.name === "AbortError");

async function enableBiometrics() {
  const o = await api("passkey.options");
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: b64ToBytes(o.challenge),
    rp: { name: "Адвент-календарь ИИЦТ", id: location.hostname },
    user: { id: b64ToBytes(o.user.id), name: o.user.name, displayName: o.user.displayName },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -8 }, { type: "public-key", alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "required", requireResidentKey: true },
    excludeCredentials: o.exclude.map((id) => ({ type: "public-key", id: b64ToBytes(id) })),
    attestation: "none", timeout: 60000,
  } });
  const r = cred.response;
  const pk = r.getPublicKey && r.getPublicKey();
  if (!pk || !r.getAuthenticatorData) throw new ApiError("Браузер устарел: обновите его, чтобы включить биометрию", 0);
  await api("passkey.add", { id: cred.id, publicKey: bytesToB64(pk), alg: r.getPublicKeyAlgorithm(),
    clientDataJSON: bytesToB64(r.clientDataJSON), authenticatorData: bytesToB64(r.getAuthenticatorData()) });
  store.set("aiict-passkey", { id: cred.id, uid: session.user.id });
}

$("#bioLogin").addEventListener("click", async () => {
  const err = $("#authError");
  const btn = $("#bioLogin");
  err.textContent = "";
  btn.disabled = true;
  try {
    const { challenge } = await api("passkey.loginOptions");
    const saved = store.get("aiict-passkey", null);
    const cred = await navigator.credentials.get({ publicKey: {
      challenge: b64ToBytes(challenge), rpId: location.hostname, userVerification: "required", timeout: 60000,
      // Ключ этого устройства, если знаем; иначе браузер предложит синхронизированные (iCloud, Google)
      allowCredentials: saved ? [{ type: "public-key", id: b64ToBytes(saved.id) }] : [],
    } });
    const r = cred.response;
    finishLogin(await api("passkey.login", { id: cred.id, clientDataJSON: bytesToB64(r.clientDataJSON),
      authenticatorData: bytesToB64(r.authenticatorData), signature: bytesToB64(r.signature) }));
    store.set("aiict-passkey", { id: cred.id, uid: session.user.id });
  } catch (x) {
    if (x.status === 404) store.del("aiict-passkey");
    err.textContent = bioCancelled(x) ? "Вход по биометрии отменён. Введите PIN-код" : x.message || "Не получилось. Введите PIN-код";
  } finally {
    btn.disabled = false;
  }
});

// После входа по PIN-коду предлагаем биометрию (создание ключа требует нажатия кнопки)
async function offerBiometrics() {
  if (store.get("aiict-passkey-skip", false) || !(await bioAvailable())) return;
  $("#sheetBody").innerHTML = `
    <div class="s-emoji">🔐</div>
    <h3>Входить по биометрии?</h3>
    <p>На этом устройстве можно входить по Face ID, Touch ID, отпечатку пальца или Windows Hello — без PIN-кода.</p>
    <p class="error" id="bioOfferErr"></p>
    <div class="actions">
      <button class="btn" id="bioYes">Включить</button>
      <button class="btn secondary" id="bioNo">Не сейчас</button>
    </div>`;
  const dlg = $("#sheet");
  if (!dlg.open) dlg.showModal();
  renderFeastLinks();
  $("#bioNo").onclick = () => { store.set("aiict-passkey-skip", true); dlg.close(); };
  $("#bioYes").onclick = async () => {
    try { await enableBiometrics(); dlg.close(); if (currentView === "profile") renderBio(); }
    catch (x) { $("#bioOfferErr").textContent = bioCancelled(x) ? "Отменено" : x.message; }
  };
}

async function renderBio() {
  const ok = await bioAvailable();
  $("#bioPanel").hidden = !ok;
  if (!ok || !session) return;
  const saved = store.get("aiict-passkey", null);
  const on = !!saved && saved.uid === session.user.id;
  $("#bioStatus").textContent = on ? "✅ На этом устройстве можно входить по биометрии." : "Выключено на этом устройстве.";
  $("#bioOn").hidden = on;
  $("#bioOff").hidden = !on;
}
$("#bioOn").addEventListener("click", async () => {
  try { await enableBiometrics(); store.del("aiict-passkey-skip"); }
  catch (x) { $("#bioStatus").textContent = bioCancelled(x) ? "Отменено." : x.message; return; }
  renderBio();
});
$("#bioOff").addEventListener("click", async () => {
  const saved = store.get("aiict-passkey", null);
  if (saved) await api("passkey.remove", { id: saved.id }).catch(() => {});
  store.del("aiict-passkey");
  store.set("aiict-passkey-skip", true);
  renderBio();
});

async function signOut(expired) {
  if (!expired) {
    await disablePush(true).catch(() => {});
    await api("logout").catch(() => {});
  }
  session = null;
  saveSession();
  stopChat();
  plState = null; plCurrent = null; plSrc = ""; clearTimeout(plTimer); $("#playlistBody").innerHTML = "";
  $("#userChip").hidden = true;
  setAdminLinks(false);
  adminState = null;
  $("#adminResult").innerHTML = "";
  location.hash = "#calendar";
  showAuth(expired ? "Сессия истекла, войдите снова" : "");
}
$("#logoutBtn").addEventListener("click", () => signOut(false));

function afterLogin() {
  const u = session.user;
  const chip = $("#userChip");
  chip.innerHTML = `<span class="avatar sm">${esc(initials(u))}</span><span class="chip-name">${esc(u.name)}</span>`;
  chip.hidden = false;
  setAdminLinks(u.admin);
  renderCalendar();
  renderProgress();
  // После сброса PIN администратором просим сразу придумать свой
  if (u.mustChange && location.hash !== "#profile") location.hash = "#profile";
  else showView(location.hash.slice(1));
  startChat();
  refreshPushBinding();
}
function setAdminLinks(on) { $$("[data-admin]").forEach((el) => { el.hidden = !on; }); }

/* ===== Разделы ===== */
const VIEWS = ["calendar", "playlist", "photos", "trees", "flakes", "rhyme", "kids", "quiz", "kino", "board", "vote", "oscar", "darts", "feast", "mail", "kompl", "budget", "chat", "profile", "admin"];
let currentView = "calendar";
function showView(v) {
  if (!VIEWS.includes(v) || (v !== "calendar" && (!API || !session))) v = "calendar";
  if (v === "admin" && !session.user.admin) v = "calendar";
  if (session?.user?.mustChange && v !== "calendar") v = "profile";
  for (const k in quizzes) if (v !== k) quizzes[k].stop();
  currentView = v;
  VIEWS.forEach((name) => { $(`#view-${name}`).hidden = name !== v; });
  // В нижнем меню нет «Ёлок» и «Снежинок» — на их странице подсвечивается «Фото»
  $$("[data-view]").forEach((a) => a.classList.toggle("active",
    a.dataset.view === v || ((v === "trees" || v === "flakes") && a.dataset.view === "photos" && !!a.closest(".tabbar"))));
  document.body.dataset.view = v;
  if (v === "playlist") loadPlaylist();
  if (v === "photos" || v === "trees" || v === "flakes") loadPhotos(v);
  if (v === "rhyme") loadRhyme();
  if (v === "kids") loadKids();
  if (quizzes[v]) quizzes[v].load();
  if (v === "board") loadBoard();
  if (v === "vote") loadVote();
  if (v === "oscar") loadOscar();
  if (v === "darts") loadDarts();
  if (v === "feast") loadFeast();
  if (v === "mail") loadMail();
  if (v === "kompl") loadKompl();
  if (v === "budget") loadBudget();
  if (v === "chat") { openChat(); fitChat(); }
  if (v === "profile") { renderProfile(); renderBio(); }
  if (v === "admin") loadAdmin();
  if (v === "calendar") { loadTiles(); requestAnimationFrame(() => goToDay(calActive, false)); }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", () => {
  const dlg = $("#sheet");
  if (dlg.open) dlg.close();
  showView(location.hash.slice(1));
});

/* ===== Главная: карусель дней ===== */
const dayLong = (d) => `${WD_FULL[dateOf(d).getDay()]}, ${d.d} декабря`;
const STATE_LABEL = { today: "Сегодня", past: "Прошло", future: "Скоро" };
// День, с которого открывается карусель: сегодня, иначе ближайший следующий, иначе последний
function focusDay() {
  return DAYS.find((d) => stateOf(d) === "today") || DAYS.find((d) => stateOf(d) === "future") || DAYS[DAYS.length - 1];
}
let calActive = focusDay().d;

function slideHtml(day) {
  const st = stateOf(day);
  const next = st === "today" ? DAYS.find((d) => stateOf(d) === "future") : null;
  const link = linkBtn(day, "btn");
  return `<article class="slide is-${st} ${day.final ? "is-final" : ""}" id="day-${day.d}" data-d="${day.d}"
      aria-label="${day.d} декабря: ${esc(day.title)}">
    <p class="s-label"><span class="pill">${STATE_LABEL[st]}</span> ${dayLong(day)}</p>
    <div class="s-top">${iconHtml(day, "s-icon")}<h3>${esc(day.title)}</h3></div>
    <p class="s-text">${esc(day.text)}</p>
    ${day.prep ? `<p class="s-prep"><b>Подготовить:</b> ${esc(day.prep)}</p>` : ""}
    ${day.result ? `<p class="s-result">${esc(day.result)}</p>` : ""}
    ${mailStatusHtml(day)}${feastStatusHtml(day)}
    ${next ? `<p class="s-next"><b>Завтра:</b> ${next.emoji} ${esc(next.title)}${next.prep ? ` — <span class="muted">${esc(next.prep)}</span>` : ""}</p>${feastStatusHtml(next)}` : ""}
    ${link ? `<div class="s-actions">${link}</div>` : ""}
  </article>`;
}
function pillHtml(day, i) {
  const st = stateOf(day);
  const gap = i > 0 && DAYS[i - 1].w !== day.w ? " week-start" : "";
  return `<button class="dpill is-${st}${gap}" role="tab" data-go="${day.d}"
      aria-label="${day.d} декабря: ${esc(day.title)}"><small>${WD[dateOf(day).getDay()]}</small><b>${day.d}</b><span>${day.emoji}</span></button>`;
}
function renderCalendar() {
  const car = $("#days");
  const keep = car.dataset.init ? car.scrollLeft : null;
  car.innerHTML = DAYS.map(slideHtml).join("");
  $("#strip").innerHTML = DAYS.map(pillHtml).join("");
  if (keep === null) { car.dataset.init = "1"; requestAnimationFrame(() => goToDay(calActive, false)); }
  else { car.scrollLeft = keep; markActive(calActive, false); }
  renderFeastLinks();
}
function goToDay(n, smooth = true) {
  const el = $(`#day-${n}`);
  if (!el) return;
  const car = $("#days");
  car.scrollTo({ left: el.offsetLeft - (car.clientWidth - el.offsetWidth) / 2, behavior: smooth ? "smooth" : "auto" });
  markActive(n, smooth);
}
function markActive(n, smooth = true) {
  calActive = n;
  const day = DAYS.find((d) => d.d === n);
  $$(".dpill").forEach((p) => p.setAttribute("aria-selected", String(Number(p.dataset.go) === n)));
  $$(".slide").forEach((s) => s.classList.toggle("active", Number(s.dataset.d) === n));
  const pill = $(`.dpill[data-go="${n}"]`);
  const strip = $("#strip");
  if (pill) strip.scrollTo({ left: pill.offsetLeft - (strip.clientWidth - pill.offsetWidth) / 2, behavior: smooth ? "smooth" : "auto" });
  if (day) $("#calWeek").textContent = `· ${WEEKS[day.w].emoji} ${WEEKS[day.w].theme}`;
}
// Какой слайд сейчас в центре — по прокрутке карусели
let calScrollT;
$("#days").addEventListener("scroll", () => {
  clearTimeout(calScrollT);
  calScrollT = setTimeout(() => {
    const car = $("#days");
    const mid = car.scrollLeft + car.clientWidth / 2;
    let best = null, dist = Infinity;
    $$(".slide").forEach((s) => {
      const c = s.offsetLeft + s.offsetWidth / 2;
      if (Math.abs(c - mid) < dist) { dist = Math.abs(c - mid); best = Number(s.dataset.d); }
    });
    if (best && best !== calActive) markActive(best);
  }, 80);
}, { passive: true });
$("#strip").addEventListener("click", (e) => { const p = e.target.closest("[data-go]"); if (p) goToDay(Number(p.dataset.go)); });
const stepDay = (k) => { const i = DAYS.findIndex((d) => d.d === calActive); goToDay(DAYS[Math.max(0, Math.min(DAYS.length - 1, i + k))].d); };
$("#calPrev").addEventListener("click", () => stepDay(-1));
$("#calNext").addEventListener("click", () => stepDay(1));
$("#calToday").addEventListener("click", () => goToDay(focusDay().d));
$("#days").addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") { e.preventDefault(); stepDay(-1); }
  if (e.key === "ArrowRight") { e.preventDefault(); stepDay(1); }
  if (e.key === "Enter" && !e.target.closest("a,button")) { e.preventDefault(); openDay(calActive); }
});
// Нажатие на карточку открывает подробности; на боковую — сначала прокручивает к ней
$("#days").addEventListener("click", (e) => {
  if (e.target.closest("a,button,input,textarea,select,label")) return;
  const slide = e.target.closest(".slide");
  if (!slide || getSelection().toString()) return;
  const n = Number(slide.dataset.d);
  n === calActive ? openDay(n) : goToDay(n);
});

/* ===== Плитки разделов: краткий статус ===== */
function renderTiles() {
  const set = (id, text, todo = false) => { const el = $(id); el.textContent = text; el.closest(".tile").classList.toggle("todo", todo); };
  if (plState) {
    const n = plState.songs.length, my = plState.myCount || 0;
    set("#tPlaylist", `${n} ${plural(n, ["песня", "песни", "песен"])}${my ? ` · ваших ${my}` : " · добавьте свою"}`, !my);
  }
  for (const [album, id] of [["photos", "#tPhotos"], ["trees", "#tTrees"], ["flakes", "#tFlakes"]]) {
    const st = albums[album].state;
    if (!st) continue;
    const n = st.photos.length;
    if (album === "flakes" && st.closed) { const w = st.photos[0]; set(id, w?.votes ? `🏆 Победитель: ${w.name}` : "🏆 Итоги подведены"); continue; }
    if (album === "flakes" && !st.photos.some((p) => p.mine)) { set(id, n ? `${n} фото · загрузите свою снежинку` : "Сфотографируйте свою снежинку", true); continue; }
    set(id, n ? `${n} фото · ${st.my ? "ваш голос ✓" : "проголосуйте ♡"}` : "Альбом пока пуст", !!n && !st.my);
  }
  if (kidsState) {
    const k = kidsState;
    set("#tKids", k.phase === "upload" ? (k.mine ? `Ваше фото загружено ✓ · всего ${k.count}` : `Загрузите детское фото · уже ${k.count}`)
      : k.phase === "guess" ? `Угадайте, кто это · ответы в ${KIDS_REVEAL_TIME}` : "🏆 Ответы открыты",
      k.phase === "upload" ? !k.mine : k.phase === "guess" && k.photos.some((p) => !p.mine && !p.guess));
  }
  for (const qz of Object.values(quizzes)) { const t = qz.tileText(); if (t) set(qz.tile, ...t); }
  if (rhymeState) {
    const r = rhymeState;
    set("#tRhyme", r.state === "soon" ? `Начнём ${RHYME_DAY} декабря` : r.state === "reveal" ? `📜 Стихотворение целиком · ${r.count} ${plural(r.count, ["строка", "строки", "строк"])}`
      : r.lastMine ? "Ваша строка последняя ✓" : r.wait ? `Ваша строка в стихе ✓ · ждём ещё ${r.wait}` : r.my ? "Можно добавить ещё строку" : "Допишите свою строку",
      r.state === "open" && !r.wait && !r.lastMine);
  }
  if (boardState) {
    const b = boardState, n = b.stickers.length;
    if (b.open === false) set("#tBoard", `Откроется ${BOARD_DAY} декабря`, false);
    else set("#tBoard", n ? `${n} ${plural(n, ["стикер", "стикера", "стикеров"])}${b.mine ? " · ваш ✓" : " · приклейте свой"}` : "Приклейте первый стикер", !b.mine);
  }
  if (oscarState) {
    const o = oscarState, n = Object.keys(o.my).length, all = OSCAR_NOMS.length;
    set("#tOscar", o.state === "soon" ? `Голосование с ${OSCAR_DAY} декабря` : o.state === "closed" ? "🏆 Вскройте конверты"
      : n ? `Голоса: ${n} из ${all}${n < all ? " · доголосуйте" : " ✓"}` : `${all} шуточных номинаций · голосуйте`, o.state === "open" && n < all);
  }
  if (dartsState) {
    const d = dartsState, me = d.rows.find((r) => r.me), lead = d.rows[0];
    set("#tDarts", me?.score != null ? `Ваш результат: ${me.score} · ${me.place} место`
      : lead?.score != null ? `Лидер: ${lead.name} · ${lead.score}` : `${DARTS_DAY} декабря · каб. 331 · ${DARTS_THROWS} бросков`);
  }
  if (feastState) {
    const n = (feastState.my || []).length;
    set("#tFeast", feastState.locked ? `🍽️ ${feastSummary()}` : n ? `Вы обещали: ${feastMine()}` : feastSummary(), !feastState.locked && !n);
    renderFeastLinks();
  }
  if (voteState) {
    const voted = voteState.my && (voteState.my.dm || voteState.my.sn);
    set("#tVote", !voteState.open ? "🏆 Итоги объявлены" : voted ? "Ваш голос учтён ✓" : `Проголосуйте до ${lastVoteDay} дек`, voteState.open && !voted);
  }
  if (mailState) {
    const mine = mailState.mine || [], got = mine.filter((l) => l.reply).length;
    const cnt = `${mailState.count} ${plural(mailState.count, ["письмо", "письма", "писем"])}`;
    set("#tMail", mailState.open ? `Ящик открыт · ${cnt}`
      : !mine.length ? `Напишите письмо · в ящике ${cnt}`
      : got < mine.length ? "Ожидаю ответа от Деда Мороза ⏳"
      : `Дед Мороз ответил ✓ · ${mine.length > 1 ? `ваших писем ${mine.length}` : "прочитайте"}`, !mailState.open && !mine.length);
    renderMailLinks();
  }
  if (budgetState) {
    const b = budgetState, n = b.items.length;
    set("#tBudget", n ? `Итого ${rub(b.total)} · ${n} ${plural(n, ["трата", "траты", "трат"])}` : "Внесите первую трату");
  }
  if (komplState) {
    const k = komplState, n = k.received.length, fresh = komplNew().length;
    const got = n ? `Вам ${n} ${plural(n, ["комплимент", "комплимента", "комплиментов"])}${fresh ? ` · новых ${fresh}` : ""}` : "";
    // Имя вытянутого коллеги на главной не показываем: экран могут видеть другие
    set("#tKompl", !k.open ? `Жребий откроется ${KOMPL_DAY} декабря` : !k.draw ? "Вытяните жребий" + (got ? ` · ${got}` : "")
      : !k.mustDone ? "Напишите комплимент по жребию" : got || "Ваш комплимент отправлен ✓", (k.open && !k.mustDone) || fresh > 0);
  }
}
async function loadTiles() {
  if (!API || !session) return;
  const [pl, ph, tr, vo, ma, qz, ki, ko, bo, os, da, fl, rh, bu, fe, kn] = await Promise.allSettled([api("song.list"), api("photo.list"),
    api("photo.list", { album: "trees" }), api("vote.get"), api("letter.get"), api("quiz.get"), api("kids.list"), api("kompl.get"), api("board.list"), api("oscar.get"), api("darts.get"), api("photo.list", { album: "flakes" }), api("rhyme.get"), api("budget.list"), api("feast.get"), api("kino.get")]);
  if (bu.status === "fulfilled") budgetState = bu.value;
  if (fe.status === "fulfilled") feastState = fe.value;
  if (rh.status === "fulfilled") rhymeState = rh.value;
  if (ko.status === "fulfilled") komplState = ko.value;
  if (os.status === "fulfilled") oscarState = os.value;
  if (da.status === "fulfilled") dartsState = da.value;
  if (bo.status === "fulfilled") boardState = bo.value;
  if (qz.status === "fulfilled") quizzes.quiz.Q.state = qz.value;
  if (kn.status === "fulfilled") quizzes.kino.Q.state = kn.value;
  if (ki.status === "fulfilled") kidsState = ki.value;
  if (pl.status === "fulfilled") plState = pl.value;
  if (ph.status === "fulfilled") albums.photos.state = ph.value;
  if (tr.status === "fulfilled") albums.trees.state = tr.value;
  if (fl.status === "fulfilled") albums.flakes.state = fl.value;
  if (vo.status === "fulfilled") voteState = vo.value;
  if (ma.status === "fulfilled") mailState = ma.value;
  renderTiles();
}

/* ===== Карточка дня ===== */
function openDay(n) {
  const day = DAYS.find((d) => d.d === n);
  if (!day) return;
  $("#sheetBody").innerHTML = `
    <p class="s-date">${WD_FULL[dateOf(day).getDay()]}, ${day.d} декабря · ${esc(WEEKS[day.w].theme)}</p>
    ${iconHtml(day, "s-emoji")}
    <h3>${esc(day.title)}</h3>
    <p>${esc(day.text)}</p>
    ${day.list ? `<ul>${day.list.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}
    ${day.prep ? `<div class="prep"><b>Что подготовить:</b> ${esc(day.prep)}</div>` : ""}
    ${day.result ? `<div class="result">${esc(day.result)}</div>` : ""}
    ${mailStatusHtml(day)}${feastStatusHtml(day)}
    ${linkBtn(day)}
    <div class="actions">
      <button class="btn secondary" data-ics="${day.d}">📅 В календарь</button>
    </div>`;
  const dlg = $("#sheet");
  if (!dlg.open) dlg.showModal();
  // Состояние ящика ещё не пришло — подгружаем, чтобы кнопка показала «Прочитать ответ», а не «Написать письмо»
  if (day.link === "mail" && API && session && !mailState) api("letter.get").then((r) => { mailState = r; renderMailLinks(); }).catch(() => {});
}
// Ссылка на раздел, который уже стоит в адресе, не вызывает hashchange — и кнопка выглядела неработающей
// (так было с «Написать письмо» в окне дня). Открываем раздел сами и закрываем окно дня.
document.addEventListener("click", (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (!a || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const v = a.getAttribute("href").slice(1);
  if (!VIEWS.includes(v)) return;
  if ($("#sheet").open) $("#sheet").close();
  if (location.hash.slice(1) === v) { e.preventDefault(); showView(v); }
});
function renderProgress() {
  const total = DAYS.length;
  const count = DAYS.filter((d) => stateOf(d) !== "future").length;
  $("#progressText").textContent = `Позади ${count} из ${total} событий`;
  $("#progressBar").style.width = `${Math.round((count / total) * 100)}%`;
}

/* ===== Экспорт в календарь (.ics) ===== */
const icsEscape = (s) => String(s).replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n");
const ymd = (dt) => `${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, "0")}${String(dt.getDate()).padStart(2, "0")}`;
function buildIcs(days) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//AIICT//Advent Calendar//RU", "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:Адвент-календарь ИИЦТ"];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  for (const day of days) {
    const desc = [day.text, ...(day.list || []).map((i) => "• " + i), day.prep ? "Что подготовить: " + day.prep : "", day.result || ""]
      .filter(Boolean).join("\n");
    lines.push("BEGIN:VEVENT", `UID:aiict-${YEAR}-12-${day.d}@aiict`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(dateOf(day))}`, `DTEND;VALUE=DATE:${ymd(new Date(YEAR, 11, day.d + 1))}`,
      `SUMMARY:${icsEscape(day.emoji + " " + day.title)}`, `DESCRIPTION:${icsEscape(desc)}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}
function downloadIcs(days, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([buildIcs(days)], { type: "text/calendar;charset=utf-8" }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ===== Викторины: «Новый год по всему миру» и «Новогоднее кино и сказки» ===== */
// Обе устроены одинаково, отличаются API (quiz.* / kino.*), днём, тайлом и текстами.
const QL = "АБВГ";
const fmtSec = (ms) => `${(ms / 1000).toFixed(1).replace(".", ",")} с`;
function makeQuiz({ key, day, end, tile, idle, verdicts }) {
  const Q = { state: null, timer: null, busy: false };
  const el = (s) => $(`#${key}${s}`);
  el("Dates").textContent = `Только ${day} декабря, до ${end} (по Москве). В ${end} выбираем победителя! Пройти можно один раз.`;
  const stop = () => { clearInterval(Q.timer); Q.timer = null; };
  async function load() {
    const body = el("Body");
    if (!Q.state) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
    try { Q.state = await api(`${key}.get`); render(); }
    catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
  }
  function boardHtml(r) {
    if (!r.board.length) return `<section class="panel"><h3>🏆 Таблица лидеров</h3><p class="muted">Пока никто не закончил викторину. Будьте первым!</p></section>`;
    const medal = (p) => (p === 1 ? "🥇" : p === 2 ? "🥈" : p === 3 ? "🥉" : `${p}.`);
    return `<section class="panel"><h3>🏆 Таблица лидеров</h3>
      <ol class="qboard">${r.board.map((b) => b.dq ? `<li class="dq ${b.me ? "me" : ""}">
        <span class="qb-place">🚫</span><span class="qb-name">${esc(b.name)}${b.me ? " (вы)" : ""}<span class="qb-dq">Дисквалифицирован: ${esc(b.dq)}</span></span>
        <b>${b.score}/${r.total}</b><span class="muted small">${fmtSec(b.ms)}</span></li>` : `<li class="${b.place === 1 ? "win" : ""} ${b.me ? "me" : ""}">
        <span class="qb-place">${medal(b.place)}</span><span class="qb-name">${esc(b.name)}${b.me ? " (вы)" : ""}</span>
        <b>${b.score}/${r.total}</b><span class="muted small">${fmtSec(b.ms)}</span></li>`).join("")}</ol>
      <p class="muted small">При равных баллах выше тот, кто ответил быстрее.${r.playing ? ` Сейчас проходят: ${r.playing}.` : ""}</p>
    </section>`;
  }
  function reviewHtml(list) {
    return `<section class="panel"><h3>Разбор ваших вопросов</h3><ol class="qreview">${list.map((q) => `<li>
        <p class="qr-q">${q.ok ? "✅" : "❌"} ${esc(q.text)}</p>
        ${q.img ? `<img class="qr-img" src="${esc(q.img)}" alt="Кадр к вопросу" loading="lazy">` : q.pic ? `<p class="qr-pic">${esc(q.pic)}</p>` : ""}
        <p class="small">Правильно: <b>${esc(q.opts[q.correct])}</b>${!q.ok ? ` · ваш ответ: ${q.chosen >= 0 ? esc(q.opts[q.chosen]) : "время вышло"}` : ""}</p>
        <p class="muted small">${esc(q.fact)}</p></li>`).join("")}</ol></section>`;
  }
  function render(msg = "", isErr = false) {
    stop();
    const r = Q.state;
    const body = el("Body");
    el("Intro").hidden = r.status === "running";
    if (r.status === "done") {
      const me = r.board.find((b) => b.me);
      const verdict = r.score >= 9 ? verdicts[0] : r.score >= 7 ? verdicts[1] : r.score >= 4 ? verdicts[2] : verdicts[3];
      body.innerHTML = `<section class="panel center qresult">
          <p class="qres-score">${r.score} <small>из ${r.total}</small></p>
          <p>${verdict}</p>
          <p class="muted small">Время: ${fmtSec(r.ms)}${me?.dq ? ` · дисквалифицирован: ${esc(me.dq)}` : me ? ` · место: ${me.place} из ${r.board.filter((b) => !b.dq).length}` : ""}</p>
        </section>
        ${boardHtml(r)}${reviewHtml(r.review)}`;
      return;
    }
    if (r.state === "soon") {
      body.innerHTML = `<section class="panel center"><p>⏳ Викторина откроется <b>${day} декабря</b>.</p></section>`;
      return;
    }
    if (r.status === "new" && r.state === "closed") {
      body.innerHTML = `<p class="center">Викторина завершена, итоги подведены в ${end}.</p>${boardHtml(r)}`;
      return;
    }
    if (r.status === "new") {
      body.innerHTML = `<section class="panel qrules">
          <h3>Правила</h3>
          <ul>
            <li>${r.total} вопросов, у каждого свои. Часть вопросов с картинками.</li>
            <li>На каждый вопрос <b>${Math.round(r.limit / 1000)} секунд</b>. Не успели — ответ не засчитывается.</li>
            <li>Пройти викторину можно <b>только один раз</b>, начать заново нельзя.</li>
            <li>Начать можно <b>до ${end}</b>. В ${end} подводим итоги и выбираем победителя.</li>
            <li>Побеждает тот, у кого больше правильных ответов, а при равенстве — кто ответил быстрее.</li>
          </ul>
          <div class="qhonest">🤝 <b>Честная игра:</b> не пользуйтесь интернетом, поисковиками, нейросетями и подсказками коллег.
            Полагайтесь только на свои знания и интуицию — так мы узнаем, кто у нас самый эрудированный!</div>
          <label class="check"><input type="checkbox" id="${key}Promise"> Обещаю отвечать сам(а), без интернета и подсказок</label>
          <button class="btn wide" id="${key}Start" disabled>Начать викторину</button>
          <p class="${isErr ? "error" : "ok"} center" role="status">${esc(msg)}</p>
        </section>
        ${boardHtml(r)}`;
      el("Promise").addEventListener("change", (e) => { el("Start").disabled = !e.target.checked; });
      el("Start").addEventListener("click", confirmStart);
      return;
    }
    // Идёт викторина: текущий вопрос
    const q = r.q;
    body.innerHTML = `<section class="panel qcard">
        <div class="qhead"><span class="muted">Вопрос ${r.i + 1} из ${r.total}</span><span class="qtime" id="${key}Time"></span></div>
        <div class="qbar"><span id="${key}Bar"></span></div>
        ${q.img ? `<img class="qimg" src="${esc(q.img)}" alt="Кадр к вопросу">` : q.pic ? `<p class="qpic" role="img" aria-label="Картинка к вопросу">${esc(q.pic)}</p>` : ""}
        <h3 class="qtext">${esc(q.text)}</h3>
        <div class="qopts">${q.opts.map((o, k) => `<button class="qopt" data-qopt="${k}"><span class="ql">${QL[k]}</span><span>${esc(o)}</span></button>`).join("")}</div>
        <p class="muted small center">🤝 Только знания и интуиция — без интернета</p>
      </section>`;
    body.querySelectorAll("[data-qopt]").forEach((b) => b.addEventListener("click", () => answer(Number(b.dataset.qopt))));
    const endAt = Date.now() + r.left;
    const tick = () => {
      const left = Math.max(0, endAt - Date.now());
      const t = el("Time"), bar = el("Bar");
      if (!t) return stop();
      t.textContent = `⏱ ${Math.ceil(left / 1000)}`;
      t.classList.toggle("hurry", left < 5000);
      bar.style.width = `${(left / r.limit) * 100}%`;
      bar.classList.toggle("hurry", left < 5000);
      if (left <= 0) { stop(); answer(-1); }
    };
    tick();
    Q.timer = setInterval(tick, 100);
  }
  // Перед началом — последнее предупреждение: второго шанса не будет
  function confirmStart() {
    const sec = Math.round((Q.state?.limit || 20000) / 1000), total = Q.state?.total || 10;
    $("#sheetBody").innerHTML = `
      <div class="s-emoji">⚠️</div>
      <h3>Внимание!</h3>
      <p>Конкурс можно пройти <b>только один раз</b>. Второго шанса не будет.</p>
      <p>Потребуется <b>3 минуты</b> свободного времени: ${total} вопросов по ${sec} секунд.</p>
      <div class="actions">
        <button class="btn" id="quizGo">Начать тест</button>
        <button class="btn secondary" id="quizLater">Пройду позже</button>
      </div>`;
    const dlg = $("#sheet");
    if (!dlg.open) dlg.showModal();
    $("#quizGo").onclick = () => { dlg.close(); start(); };
    $("#quizLater").onclick = () => { dlg.close(); location.hash = "#calendar"; };
  }
  async function start() {
    el("Start").disabled = true;
    try { Q.state = await api(`${key}.start`, { promise: true }); render(); window.scrollTo(0, 0); }
    catch (e) { render(e.message, true); }
  }
  async function answer(choice) {
    if (Q.busy || !Q.state || Q.state.status !== "running") return;
    Q.busy = true;
    stop();
    const body = el("Body");
    const opts = [...body.querySelectorAll("[data-qopt]")];
    opts.forEach((b) => { b.disabled = true; });
    const picked = body.querySelector(`[data-qopt="${choice}"]`);
    if (picked) picked.classList.add("picked");
    try {
      const res = await api(`${key}.answer`, { i: Q.state.i, choice });
      Q.state = res;
      if (!res.last) { render(); return; }
      // Подсвечиваем правильный ответ и показываем факт, затем — следующий вопрос
      const L = res.last;
      opts.forEach((b) => {
        const k = Number(b.dataset.qopt);
        b.classList.toggle("right", k === L.correct);
        b.classList.toggle("wrong", k === L.chosen && !L.ok);
      });
      const card = body.querySelector(".qcard");
      card.insertAdjacentHTML("beforeend", `<div class="qfeedback ${L.ok ? "good" : "bad"}">
        <b>${L.ok ? "✅ Верно!" : L.chosen < 0 ? "⏰ Время вышло" : "❌ Неверно"}</b>
        <p class="small">${esc(L.fact)}</p>
        <button class="btn wide" id="${key}Next">${res.status === "done" ? "Посмотреть результат" : "Следующий вопрос →"}</button></div>`);
      el("Next").addEventListener("click", () => { render(); window.scrollTo(0, 0); });
      card.querySelector(".qfeedback").scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (e) {
      await load();
      el("Body").insertAdjacentHTML("afterbegin", `<p class="error center">${esc(e.message)}</p>`);
    } finally { Q.busy = false; }
  }
  // Подпись на плитке главной
  function tileText() {
    const q = Q.state;
    if (!q) return null;
    const me = q.board.find((r) => r.me);
    return [q.status === "done" ? `Ваш результат: ${q.score} из ${q.total}${me?.dq ? " · дисквалификация" : me ? ` · ${me.place} место` : ""}`
      : q.state === "soon" ? `Откроется ${day} декабря` : q.state === "closed" ? "🏆 Итоги викторины"
      : q.status === "running" ? "Продолжите викторину" : `${idle} · до ${end}`, q.state === "open" && q.status !== "done"];
  }
  return { Q, key, tile, load, stop, tileText };
}
const quizzes = {
  quiz: makeQuiz({ key: "quiz", day: QUIZ_DAY, end: QUIZ_END_TIME, tile: "#tQuiz", idle: "10 вопросов",
    verdicts: ["Настоящий знаток мировых традиций! 🎓", "Отличный результат! 🎉", "Неплохо! Теперь вы знаете ещё больше 🌍", "Зато теперь вы знаете много нового 🎄"] }),
  kino: makeQuiz({ key: "kino", day: KINO_DAY, end: KINO_END_TIME, tile: "#tKino", idle: "10 вопросов",
    verdicts: ["Настоящий киноман! Хоть сейчас в жюри 🎬", "Отличный результат! 🍿", "Неплохо! Пора пересмотреть любимые фильмы 📺", "Зато теперь есть что посмотреть на праздниках 🎄"] }),
};

/* ===== Тайное голосование ===== */
const lastVoteDay = VOTE_RESULTS_DAY - 1;
$("#voteDeadline").textContent = `Голос можно менять до ${lastVoteDay} декабря включительно. Итоги огласим ${VOTE_RESULTS_DAY} декабря.`;
let voteState = null;

async function loadVote() {
  const body = $("#voteBody");
  if (!voteState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { voteState = await api("vote.get"); renderVote(); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}
function renderVote(msg = "", isErr = false) {
  const r = voteState;
  const body = $("#voteBody");
  const voters = `${r.voters} ${plural(r.voters, ["человек", "человека", "человек"])}`;
  if (!r.open) {
    const block = (role, title, img) => {
      const list = r.results[role];
      const max = list[0]?.votes || 1;
      return `<section class="panel role">
        <div class="role-head"><img src="${img}" alt="" height="64"><h3>${title}</h3></div>
        ${list.length ? `<ol class="results">${list.map((c, i) => `<li class="${c.votes === list[0].votes ? "win" : ""}">
          <span class="r-name">${c.votes === list[0].votes ? "🏆 " : ""}${esc(c.name)}</span>
          <span class="r-bar"><span style="width:${Math.round((c.votes / max) * 100)}%"></span></span>
          <b>${c.votes}</b></li>`).join("")}</ol>` : `<p class="muted">Голосов нет</p>`}
      </section>`;
    };
    body.innerHTML = `<p class="center">🎉 Голосование завершено, проголосовали ${voters}.</p>
      ${block("dm", "Дед Мороз", DM)}${block("sn", "Снегурочка", SN)}`;
    return;
  }
  if (!r.candidates.length) {
    body.innerHTML = `<section class="panel"><p>Пока, кроме вас, никто не зарегистрировался. Пригласите коллег в приложение — и они появятся в списке кандидатов.</p></section>`;
    return;
  }
  const options = (sel) => `<option value="">— не выбрано —</option>` +
    r.candidates.map((c) => `<option value="${esc(c.id)}" ${c.id === sel ? "selected" : ""}>${esc(c.name)}</option>`).join("");
  const nameOf = (id) => r.candidates.find((c) => c.id === id)?.name;
  const current = (id) => (id ? `Ваш голос: <b>${esc(nameOf(id) || "кандидат удалён")}</b>` : "Вы ещё не выбрали");
  body.innerHTML = `
    <section class="panel role">
      <div class="role-head"><img src="${DM}" alt="" height="64"><div><h3>Дед Мороз</h3><p class="muted small">${current(r.my.dm)}</p></div></div>
      <select id="voteDm" aria-label="Кандидат в Деды Морозы">${options(r.my.dm)}</select>
    </section>
    <section class="panel role">
      <div class="role-head"><img src="${SN}" alt="" height="64"><div><h3>Снегурочка</h3><p class="muted small">${current(r.my.sn)}</p></div></div>
      <select id="voteSn" aria-label="Кандидат в Снегурочки">${options(r.my.sn)}</select>
    </section>
    <button class="btn wide" id="voteSave">${r.my.dm || r.my.sn ? "Изменить голос" : "Проголосовать"}</button>
    <p class="${isErr ? "error" : "ok"} center" role="status">${msg}</p>
    <p class="muted center small">🔒 Уже проголосовали: ${voters}. Кто за кого — не видит никто.</p>`;
  $("#voteSave").addEventListener("click", saveVote);
}
async function saveVote() {
  const dm = $("#voteDm").value || null, sn = $("#voteSn").value || null;
  if (!dm && !sn) return renderVote("Выберите хотя бы одного кандидата", true);
  if (dm && dm === sn) return renderVote("Один человек не может быть и Дедом Морозом, и Снегурочкой", true);
  $("#voteSave").disabled = true;
  try { voteState = await api("vote.set", { dm, sn }); renderVote(`✓ Голос сохранён. Его можно изменить до ${lastVoteDay} декабря`); }
  catch (e) { renderVote(e.message, true); }
}

/* ===== «Оскар отдела» ===== */
let oscarState = null;
let oscarBusy = false;
const oscarOpened = () => new Set(store.get("aiict-oscar-open", []));
async function loadOscar() {
  const body = $("#oscarBody");
  if (!oscarState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { oscarState = await api("oscar.get"); renderOscar(); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}
const oscarHead = (n) => `<div class="osc-head"><span class="osc-ico" aria-hidden="true">${n.emoji}</span>
  <div><h3>${esc(n.title)}</h3><p class="muted small">${esc(n.text)}</p></div></div>`;
// Список номинантов с полосками: выигравшие (в том числе при ничьей) — золотом
const oscarList = (list) => {
  if (!list.length) return `<p class="muted small">В этой номинации никто не получил голосов</p>`;
  const max = list[0].votes;
  return `<ol class="results">${list.map((c) => `<li class="${c.votes === max ? "win" : ""}">
    <span class="r-name">${c.votes === max ? "🏆 " : ""}${esc(c.name)}</span>
    <span class="r-bar"><span style="width:${Math.round((c.votes / max) * 100)}%"></span></span><b>${c.votes}</b></li>`).join("")}</ol>`;
};
const oscarWinners = (list) => (list.length ? list.filter((c) => c.votes === list[0].votes).map((c) => c.name) : []);
function renderOscar(msg = "", isErr = false) {
  const o = oscarState;
  const body = $("#oscarBody");
  const voters = `${o.voters} ${plural(o.voters, ["человек", "человека", "человек"])}`;
  $("#oscarInfo").textContent = o.state === "soon" ? `Голосование откроется ${OSCAR_DAY} декабря в 00:00. А пока — присмотритесь к коллегам 👀`
    : o.state === "open" ? `Голос можно менять до ${OSCAR_RESULTS_DAY - 1} декабря включительно. Победителей объявим ${OSCAR_RESULTS_DAY} декабря на большом финале.`
    : `Голосование завершено, проголосовали ${voters}. Вскрывайте конверты!`;

  if (o.state === "soon") {
    body.innerHTML = `<div class="osc-grid">${OSCAR_NOMS.map((n) => `<section class="panel osc-card">${oscarHead(n)}</section>`).join("")}</div>`;
    return;
  }
  if (o.state === "closed") {
    const opened = oscarOpened();
    const allOpen = OSCAR_NOMS.every((n) => opened.has(n.id));
    body.innerHTML = `
      <div class="row center-row">${allOpen ? "" : `<button class="btn secondary" id="oscarOpenAll">✉️ Вскрыть все конверты</button>`}</div>
      <div class="osc-grid">${OSCAR_NOMS.map((n) => {
        const list = o.results[n.id] || [];
        const w = oscarWinners(list);
        return `<section class="panel osc-card">${oscarHead(n)}
          ${opened.has(n.id) ? `<div class="osc-win">${w.length ? `<p class="osc-name">🏆 ${w.map(esc).join(", ")}</p>
            <details><summary>Все номинанты</summary>${oscarList(list)}</details>`
            : `<p class="muted">Никто не получил голосов — статуэтка остаётся у Деда Мороза 🎅</p>`}</div>`
            : `<button class="envelope" data-env="${esc(n.id)}"><span aria-hidden="true">✉️</span> Вскрыть конверт</button>`}
        </section>`;
      }).join("")}</div>`;
    const open = (ids) => { store.set("aiict-oscar-open", [...new Set([...oscarOpened(), ...ids])]); renderOscar(); };
    body.querySelectorAll("[data-env]").forEach((b) => b.addEventListener("click", () => open([b.dataset.env])));
    $("#oscarOpenAll")?.addEventListener("click", () => open(OSCAR_NOMS.map((n) => n.id)));
    return;
  }
  if (!o.candidates.length) {
    body.innerHTML = `<section class="panel"><p>Пока, кроме вас, никто не зарегистрировался. Пригласите коллег в приложение — и они появятся в списке номинантов.</p></section>`;
    return;
  }
  const done = Object.keys(o.my).length;
  const options = (sel) => `<option value="">— пока не выбрано —</option>` +
    o.candidates.map((c) => `<option value="${esc(c.id)}" ${c.id === sel ? "selected" : ""}>${esc(c.name)}</option>`).join("");
  body.innerHTML = `
    <section class="panel osc-progress">
      <p><b>Вы проголосовали в ${done} из ${OSCAR_NOMS.length} ${plural(OSCAR_NOMS.length, ["номинации", "номинациях", "номинациях"])}</b></p>
      <div class="bar"><span style="width:${Math.round((done / OSCAR_NOMS.length) * 100)}%"></span></div>
      <p class="muted small">Голос сохраняется сразу, как только вы выбрали коллегу. 🔒 Уже голосуют: ${voters}. Кто за кого — не видит никто.</p>
      <p class="${isErr ? "error" : "ok"}" role="status">${esc(msg)}</p>
    </section>
    <div class="osc-grid">${OSCAR_NOMS.map((n) => `<section class="panel osc-card ${o.my[n.id] ? "done" : ""}">${oscarHead(n)}
      <select data-nom="${esc(n.id)}" aria-label="Номинант: ${esc(n.title)}">${options(o.my[n.id])}</select>
    </section>`).join("")}</div>
    ${o.results ? `<details class="panel osc-admin"><summary>🛠️ Промежуточные итоги — видны только администратору</summary>
      <p class="muted small">Только число голосов, без имён голосовавших. Пригодится, чтобы заранее подготовить награды.</p>
      ${OSCAR_NOMS.map((n) => `<h4>${n.emoji} ${esc(n.title)}</h4>${oscarList(o.results[n.id] || [])}`).join("")}</details>` : ""}`;
  body.querySelectorAll("select[data-nom]").forEach((sel) => sel.addEventListener("change", saveOscar));
}
async function saveOscar() {
  if (oscarBusy) return;
  oscarBusy = true;
  const sels = $$("#oscarBody select[data-nom]");
  const picks = Object.fromEntries(sels.map((x) => [x.dataset.nom, x.value || null]));
  sels.forEach((x) => { x.disabled = true; });
  const y = window.scrollY;
  try { oscarState = await api("oscar.set", { picks }); renderOscar("✓ Голос сохранён"); }
  catch (e) { renderOscar(e.message, true); }
  finally { oscarBusy = false; window.scrollTo(0, y); }
}

/* ===== Турнир по дартсу ===== */
// В таблице — все зарегистрированные участники. Очки видят все, заносит только администратор
let dartsState = null;
let dartsMsg = { text: "", err: false };
async function loadDarts() {
  const body = $("#dartsBody");
  if (!dartsState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { dartsState = await api("darts.get"); renderDarts(); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}
function renderDarts() {
  const d = dartsState, body = $("#dartsBody");
  $("#dartsRules").innerHTML = `<li>Турнир — <b>${DARTS_DAY} декабря</b>. У каждого участника <b>${DARTS_THROWS} бросков</b>, очки за все броски складываются.</li>
    <li>Бросать можно в любое время в течение дня в <b>кабинете 331</b>.</li>
    <li>Побеждает тот, кто наберёт больше всех очков: ему достаётся титул «Снайпер года» и <b>вкусный приз для меткости</b> 🍾</li>
    <li>Результаты заносит администратор — они сразу появляются в таблице.</li>`;
  const total = d.rows.length;
  $("#dartsInfo").textContent = `В таблице ${total} ${plural(total, ["участник", "участника", "участников"])} — все, кто зарегистрирован в приложении. Сыграли: ${d.played}.`;
  const lead = d.rows.filter((r) => r.place === 1);
  const cell = (r) => d.canEdit
    ? `<input class="darts-in" type="number" inputmode="numeric" min="0" max="${DARTS_MAX}" step="1" data-id="${esc(r.id)}"
        value="${r.score ?? ""}" placeholder="—" aria-label="Очки: ${esc(r.name)}">`
    : `<b>${r.score ?? "—"}</b>`;
  body.innerHTML = `
    ${lead.length ? `<section class="panel darts-lead"><span aria-hidden="true">🏆</span>
      <div><p class="muted small">${d.played === total ? "Победитель" : "Лидер турнира"}</p>
      <p class="osc-name">${lead.map((r) => esc(r.name)).join(", ")} · ${lead[0].score}</p></div></section>` : ""}
    <section class="panel">
      ${d.canEdit ? `<p class="muted small">🛠️ Вы администратор: впишите сумму очков (0–${DARTS_MAX}) и нажмите Enter или перейдите к следующему полю — результат сохранится. Чтобы стереть результат, очистите поле.</p>` : ""}
      <p class="darts-st ${dartsMsg.err ? "error" : "ok"}" role="status">${esc(dartsMsg.text)}</p>
      <table class="darts">
        <thead><tr><th>Место</th><th>Участник</th><th>Очки</th></tr></thead>
        <tbody>${d.rows.map((r) => `<tr class="${r.place === 1 ? "win" : ""} ${r.me ? "me" : ""}">
          <td>${r.place ? (["🥇", "🥈", "🥉"][r.place - 1] || r.place) : "—"}</td>
          <td>${esc(r.name)}${r.me ? ` <span class="tag">вы</span>` : ""}</td>
          <td>${cell(r)}</td></tr>`).join("")}</tbody>
      </table>
    </section>`;
  dartsMsg = { text: "", err: false };
  body.querySelectorAll(".darts-in").forEach((inp) => {
    inp.addEventListener("change", () => saveDarts(inp));
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } });
  });
}
async function saveDarts(inp) {
  const v = inp.value.trim(), id = inp.dataset.id;
  const row = dartsState.rows.find((r) => r.id === id);
  if ((row?.score ?? "") === (v === "" ? "" : Number(v))) return;
  inp.disabled = true;
  const y = window.scrollY;
  try {
    dartsState = await api("darts.set", { id, score: v === "" ? null : Number(v) });
    dartsMsg = { text: `✓ ${row?.name || "Результат"}: ${v === "" ? "результат стёрт" : `${v} ${plural(Number(v), ["очко", "очка", "очков"])}`}`, err: false };
  } catch (e) { dartsMsg = { text: e.message, err: true }; }
  renderDarts(); renderTiles();
  window.scrollTo(0, y);
}

/* ===== Новогодний плейлист (Яндекс Музыка) ===== */
let plState = null;
let plCurrent = null; // uid песни, открытой в плеере
let plSrc = "";       // что сейчас загружено в плеер — чтобы не перезагружать его без нужды
let plTimer = null;
const plAlbums = new Map(); // track → album для старых записей без альбома (узнаём один раз)
const ymEmbed = (s) => `https://music.yandex.ru/iframe/${s.album ? `album/${s.album}/` : ""}track/${s.track}`;

// Каркас раздела создаётся один раз. Плеер (iframe) живёт отдельно от формы и списка:
// если перерисовывать его вместе со списком, браузер каждый раз заново грузит весь плеер Яндекс Музыки.
function plSkeleton() {
  const body = $("#playlistBody");
  if (body.querySelector("#plPlayer")) return;
  body.innerHTML = `
    <div id="plForm"></div>
    <section class="panel player" id="plPlayer" aria-label="Плеер" hidden>
      <p class="p-title" id="plTitle"></p>
      <div class="p-frame">
        <iframe id="plFrame" title="Плеер Яндекс Музыки" allow="autoplay; encrypted-media; clipboard-write"></iframe>
        <p class="p-wait" id="plWait" hidden></p>
      </div>
      <div class="row">
        <button class="btn secondary" id="plPrev">⏮ Предыдущая</button>
        <button class="btn secondary" id="plNext">Следующая ⏭</button>
        <a class="btn secondary" id="plOpen" target="_blank" rel="noopener">Открыть в Яндекс Музыке ↗</a>
      </div>
      <p class="muted small">Если плеер не загрузился или играет только отрывок, войдите в Яндекс в этом браузере или откройте песню в Яндекс Музыке.</p>
    </section>
    <div id="plList"></div>`;
  const step = (d) => {
    const songs = plState?.songs || [], i = songs.findIndex((s) => s.id === plCurrent);
    if (songs.length) plPlay(songs[(i + d + songs.length) % songs.length].id);
  };
  $("#plPrev").addEventListener("click", () => step(-1));
  $("#plNext").addEventListener("click", () => step(1));
  $("#plFrame").addEventListener("load", () => {
    if (!plSrc) return; // about:blank при вставке в страницу
    clearTimeout(plTimer);
    $("#plWait").hidden = true;
  });
}

async function loadPlaylist() {
  plSkeleton();
  // Заранее открываем соединение с Яндекс Музыкой — плеер стартует быстрее
  if (!document.querySelector('link[href="https://music.yandex.ru"]')) {
    for (const rel of ["preconnect", "dns-prefetch"]) {
      const l = document.createElement("link"); l.rel = rel; l.href = "https://music.yandex.ru"; document.head.append(l);
    }
  }
  if (!plState) $("#plList").innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { plState = await api("song.list"); renderPlaylist(); }
  catch (e) { $("#plList").innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}

function plPlay(id) {
  plCurrent = id;
  plRenderSongs();
  plUpdatePlayer();
  $("#plPlayer")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function plUpdatePlayer() {
  const songs = plState.songs, n = songs.length;
  if (plCurrent && !songs.some((s) => s.id === plCurrent)) plCurrent = null;
  const idx = songs.findIndex((s) => s.id === plCurrent), cur = songs[idx];
  const box = $("#plPlayer"), frame = $("#plFrame"), wait = $("#plWait");
  if (!cur) {
    box.hidden = true; clearTimeout(plTimer);
    if (plSrc) { plSrc = ""; frame.src = "about:blank"; } // песню убрали — остановить звук
    return;
  }
  box.hidden = false;
  $("#plTitle").textContent = `♫ ${idx + 1}. ${cur.title}`;
  $("#plOpen").href = cur.url;
  $("#plPrev").disabled = $("#plNext").disabled = n < 2;

  const song = { ...cur, album: cur.album || plAlbums.get(cur.track) || null };
  if (ymEmbed(song) === plSrc) return; // эта песня уже в плеере
  clearTimeout(plTimer);
  wait.hidden = false;
  wait.textContent = "Загружаем плеер Яндекс Музыки…";
  // Без номера альбома встроенный плеер Яндекса песню часто не открывает — узнаём альбом по ссылке
  if (!song.album && !plAlbums.has(cur.track)) {
    plAlbums.set(cur.track, null);
    try { const r = await api("song.lookup", { url: cur.url }); if (r.album) { plAlbums.set(cur.track, r.album); song.album = r.album; } } catch {}
    if (plCurrent !== cur.id) return; // пока ждали, выбрали другую песню
  }
  plSrc = ymEmbed(song);
  frame.src = plSrc;
  plTimer = setTimeout(() => {
    wait.innerHTML = `Плеер Яндекс Музыки отвечает медленно…<br><a href="${esc(cur.url)}" target="_blank" rel="noopener">Открыть песню в Яндекс Музыке ↗</a>`;
  }, 8000);
}

function plRenderSongs() {
  const songs = plState.songs, n = songs.length;
  $("#plList").innerHTML = `
    <div class="list-head">
      <h2>В плейлисте ${n} ${plural(n, ["песня", "песни", "песен"])}</h2>
      ${n ? `<span class="row pl-tools"><button class="ghost" id="plExport">📤 В Яндекс Музыку</button><button class="ghost" id="plCopy">📋 Скопировать ссылки</button></span>` : ""}
    </div>
    ${n ? `<details class="panel pl-export" id="plExportHelp">
      <summary>Как перенести плейлист в Яндекс Музыку</summary>
      <ol class="small">
        <li>Нажмите «📤 В Яндекс Музыку» — список песен скопируется и скачается файлом <code>aiict-playlist.txt</code>.</li>
        <li>Откройте <a href="https://music.yandex.ru/import" target="_blank" rel="noopener">music.yandex.ru/import</a> (войдите в свой аккаунт).</li>
        <li>Вставьте список в поле или загрузите файл и нажмите «Найти» — Яндекс Музыка соберёт новый плейлист.</li>
      </ol>
      <p class="muted small">Песни ищутся по «Исполнитель - Название», поэтому редкие треки иногда приходится добавить вручную.</p>
    </details>` : ""}
    ${n ? `<ol class="songs">${songs.map((s, i) => `
      <li class="panel song ${s.mine ? "mine" : ""} ${s.id === plCurrent ? "playing" : ""}">
        <span class="s-num">${i + 1}</span>
        <div>
          <p class="s-title">${esc(s.title)}</p>
          <p class="s-meta muted">${esc(s.name)}${s.mine ? " (вы)" : ""} · <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url.replace("https://", ""))}</a></p>
        </div>
        <div class="s-actions">
          ${s.canDelete ? `<button class="s-del" data-id="${esc(s.id)}" aria-label="Убрать: ${esc(s.title)}" title="Убрать из плейлиста">✕</button>` : ""}
          <button class="s-play" data-id="${esc(s.id)}" aria-label="Слушать: ${esc(s.title)}">${s.id === plCurrent ? "♫" : "▶"}</button>
        </div>
      </li>`).join("")}</ol>` : `<p class="muted center">Плейлист пока пуст. Добавьте первую песню!</p>`}`;

  $$("#plList .s-play").forEach((b) => b.addEventListener("click", () => plPlay(b.dataset.id)));
  $$("#plList .s-del").forEach((b) => b.addEventListener("click", async () => {
    const s = songs.find((x) => x.id === b.dataset.id);
    if (!confirm(`Убрать из плейлиста «${s.title}»?`)) return;
    try { plState = await api("song.delete", { id: s.id }); renderPlaylist("Песня убрана"); }
    catch (x) { renderPlaylist(x.message, true); }
  }));
  // Экспорт для импорта в Яндекс Музыку: по строке «Исполнитель - Название» на песню
  $("#plExport")?.addEventListener("click", async () => {
    const text = songs.map((s) => s.title.replace(/\s+[—–]\s+/, " - ")).join("\n") + "\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    a.download = "aiict-playlist.txt";
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    try { await navigator.clipboard.writeText(text); $("#plExport").textContent = "✓ Скопировано и скачано"; }
    catch { $("#plExport").textContent = "✓ Файл скачан"; }
    $("#plExportHelp").open = true;
  });
  $("#plCopy")?.addEventListener("click", async () => {
    const text = songs.map((s, i) => `${i + 1}. ${s.title} — ${s.url}`).join("\n");
    try { await navigator.clipboard.writeText(text); $("#plCopy").textContent = "✓ Скопировано"; }
    catch { prompt("Скопируйте список:", text); }
  });
}

function renderPlaylist(msg = "", isErr = false, keep = null) {
  plSkeleton();
  const { songs, myCount = 0, limit = 30 } = plState;
  $("#plForm").innerHTML = `
    <form class="panel song-form" id="songForm">
      <b>Добавьте песню${myCount ? ` <span class="muted small">· вы добавили ${myCount} из ${limit}</span>` : ""}</b>
      <label>Ссылка на песню в Яндекс Музыке
        <input id="songUrl" type="url" inputmode="url" required placeholder="https://music.yandex.ru/album/…/track/…" value="${esc(keep?.url || "")}">
      </label>
      <label>Исполнитель и название <span class="muted small" id="songLookup">подставится по ссылке</span>
        <input id="songTitle" maxlength="120" placeholder="Например, Frank Sinatra — Jingle Bells" value="${esc(keep?.title || "")}">
      </label>
      <div class="row"><button class="btn" id="songSave">🎶 Добавить в плейлист</button></div>
      <p class="${isErr ? "error" : "ok"}" role="status">${esc(msg)}</p>
    </form>`;
  plRenderSongs();
  plUpdatePlayer();

  // Автоподстановка названия: после вставки или ввода ссылки спрашиваем сервер
  let autoTitle = null, lookupTimer = null, lookupSeq = 0;
  const lookup = async () => {
    const url = $("#songUrl").value.trim(), hint = $("#songLookup"), ti = $("#songTitle");
    if (!/music\.yandex\.[a-z]+\/(.*track|album)\/\d+/.test(url)) { hint.textContent = "подставится по ссылке"; return; }
    const seq = ++lookupSeq;
    hint.textContent = "ищем название…";
    try {
      const r = await api("song.lookup", { url, title: ti.value === autoTitle ? "" : ti.value });
      if (seq !== lookupSeq) return;
      if (!ti.value.trim() || ti.value === autoTitle) { ti.value = r.title; autoTitle = r.title; }
      hint.textContent = songs.some((s) => s.track === r.track) ? "⚠️ эта песня уже в плейлисте" : "✓ найдено в Яндекс Музыке";
    } catch (x) {
      if (seq !== lookupSeq) return;
      const tr = url.match(/track\/(\d+)/)?.[1];
      hint.textContent = tr && songs.some((s) => s.track === tr) ? "⚠️ эта песня уже в плейлисте"
        : x.status === 404 ? "не нашли — впишите вручную" : x.message.replace(/^Это ссылка на альбом/, "альбом");
    }
  };
  $("#songUrl").addEventListener("input", () => { clearTimeout(lookupTimer); lookupTimer = setTimeout(lookup, 400); });
  $("#songForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = $("#songTitle").value, url = $("#songUrl").value;
    $("#songSave").disabled = true;
    try { plState = await api("song.add", { title, url }); renderPlaylist("✓ Песня добавлена. Можно добавить ещё!"); }
    catch (x) { renderPlaylist(x.message, true, { title, url }); }
  });
}

/* ===== Фотоальбомы и голосование ===== */
// photos — «День фотографий», trees — «Ёлка из подручного», flakes — «Снежинки» (анонимно, одно фото); у каждого альбома своё голосование
const albums = {
  photos: { state: null, busy: false, upload: "⬆️ Загрузить готовые фото", empty: "Альбом пока пуст — загрузите первое фото!" },
  trees: { state: null, busy: false, upload: "⬆️ Загрузить фото ёлки", empty: "Ёлок пока нет — загрузите первую!" },
  flakes: { state: null, busy: false, upload: "⬆️ Загрузить фото своей снежинки", empty: "Снежинок пока нет — загрузите первую!" },
};
const MAX_SIDE = 2560;

async function loadPhotos(album) {
  const body = $(`#${album}Body`);
  if (!albums[album].state) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { albums[album].state = await api("photo.list", { album }); renderPhotos(album); backfillThumbs(album); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}

function renderPhotos(album, msg = "", isErr = false) {
  const A = albums[album];
  const { photos, my, voters, limit = 30, hidden = false, closed = false } = A.state;
  const n = photos.length;
  const top = hidden ? 0 : Math.max(0, ...photos.filter((p) => !p.late).map((p) => p.votes || 0));
  const [rd, rh, rm] = ALBUM_RESULTS[album];
  const until = `${rh}:${String(rm).padStart(2, "0")} МСК ${rd} декабря`;
  const mineCount = photos.filter((p) => p.mine).length;
  const body = $(`#${album}Body`);
  const single = limit === 1, full = mineCount >= limit || (single && closed);
  const label = (p) => p.name ? `${esc(p.name)}${p.mine ? " (вы)" : ""}` : "❄️ Аноним";
  body.innerHTML = `
    <section class="panel upload-panel">
      <p class="flakes-when">${album === "flakes"
        ? (closed ? "🏆 Голосование закрыто — победитель объявлен!" : `⏳ Число голосов скрыто до ${until} — тогда объявим победителя.`)
        : closed ? "🏆 Голосование закрыто — победитель определён! Новые фото можно загружать, но они идут вне конкурса."
        : `⏳ Голосование до ${until} — тогда определим победителя. Фото, загруженные позже, пойдут вне конкурса.`}</p>
      ${full && single && !A.busy ? "" : `<label class="btn upload ${A.busy ? "busy" : ""}">${A.busy ? "⏳ Загрузка…" : A.upload}
        <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" ${single ? "" : "multiple"} data-ph-input hidden ${A.busy ? "disabled" : ""}>
      </label>`}
      <p class="muted small">${single
        ? (closed ? "" : full ? "✓ Ваше фото в альбоме. Чтобы заменить его, удалите прежнее (✕) и загрузите новое." : "Можно загрузить одно фото.")
        : `${mineCount ? `Вы загрузили ${mineCount} ${plural(mineCount, ["фото", "фото", "фото"])}. ` : ""}Можно выбрать сразу несколько снимков.`}</p>
      <p class="${isErr ? "error" : "ok"}" role="status" data-ph-status>${msg}</p>
    </section>

    <div class="list-head">
      <h2>В альбоме ${n} фото</h2>
      ${voters ? `<span class="muted small">${voters} ${plural(voters, ["голос", "голоса", "голосов"])}</span>` : ""}
    </div>
    ${n ? `<div class="gallery">${photos.map((p) => {
      const leader = !p.late && top > 0 && p.votes === top;
      const voted = p.id === my;
      return `<figure class="${leader ? "leader" : ""} ${p.mine ? "mine" : ""}">
        <a href="${esc(p.url)}" target="_blank" rel="noopener"><img src="${esc(p.thumb || p.url)}" alt="Фото: ${p.name ? esc(p.name) : "автор скрыт"}" loading="lazy" decoding="async"></a>
        ${leader ? `<span class="crown" title="Лидер голосования">🏆</span>` : ""}
        ${p.canDelete ? `<button class="ph-del" data-ph-del="${esc(p.id)}" aria-label="Удалить фото">✕</button>` : ""}
        <figcaption>
          <span class="ph-name">${label(p)}${p.late ? ` <small class="ph-late">вне конкурса</small>` : ""}</span>
          ${p.late ? "" : `<button class="ph-vote ${voted ? "on" : ""}" data-ph-vote="${esc(p.id)}" ${p.mine ? "disabled title=\"Своё фото\"" : closed ? "disabled title=\"Голосование закрыто\"" : ""}
            aria-pressed="${voted}" aria-label="${voted ? "Убрать голос" : "Голосовать за это фото"}">${voted ? "♥" : "♡"}${p.votes == null ? "" : ` ${p.votes}`}</button>`}
        </figcaption>
      </figure>`;
    }).join("")}</div>` : `<p class="muted center">${A.empty}</p>`}`;

  body.querySelector("[data-ph-input]")?.addEventListener("change", (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    if (files.length) uploadPhotos(album, files);
  });
  body.querySelectorAll("[data-ph-vote]").forEach((b) => b.addEventListener("click", async () => {
    const id = b.dataset.phVote;
    b.disabled = true;
    try { A.state = await api("photo.vote", { album, id: id === A.state.my ? null : id }); renderPhotos(album, A.state.my ? "♥ Голос учтён" : "Голос убран"); }
    catch (x) { renderPhotos(album, x.message, true); }
  }));
  body.querySelectorAll("[data-ph-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Удалить это фото из альбома?")) return;
    try { A.state = await api("photo.delete", { id: b.dataset.phDel }); renderPhotos(album, "Фото удалено"); }
    catch (x) { renderPhotos(album, x.message, true); }
  }));
}

// Большие снимки уменьшаем до 2560 px по длинной стороне; HEIC и др. переводим в JPEG
async function prepareImage(file) {
  const web = /^image\/(jpeg|png|webp)$/.test(file.type);
  let bmp = null;
  try { bmp = await createImageBitmap(file); } catch { /* формат не читается браузером */ }
  if (!bmp) {
    if (web) return file;
    throw new Error("формат не поддерживается — сохраните как JPG или PNG");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  if (web && scale === 1 && file.size < 4e6) return file;
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("не удалось обработать"))), "image/jpeg", 0.9));
}

// Загрузка файла в хранилище по подписанной ссылке (Cache-Control входит в подпись)
async function putFile(url, blob, type, cache) {
  const headers = { "Content-Type": type };
  if (cache) headers["Cache-Control"] = cache;
  let res;
  try { res = await fetch(url, { method: "PUT", body: blob, headers }); }
  catch { throw new Error("нет связи с хранилищем"); }
  if (!res.ok) throw new Error(`хранилище ответило ${res.status}`);
}

// Миниатюра для сетки альбома: ~480 px по короткой стороне (ячейка квадратная, края обрезаются), JPEG
const THUMB_SIDE = 480;
async function makeThumb(blob) {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, THUMB_SIDE / Math.min(bmp.width, bmp.height), 1200 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("не удалось сделать миниатюру"))), "image/jpeg", 0.8));
}

// Фото, загруженные до появления миниатюр: браузер автора или администратора делает их сам, по одной, в фоне
const thumbTried = new Set();
let thumbQueue = Promise.resolve();
function backfillThumbs(album) {
  const todo = (albums[album].state?.photos || []).filter((p) => !p.thumb && p.canDelete && !thumbTried.has(p.id));
  if (!todo.length) return;
  todo.forEach((p) => thumbTried.add(p.id));
  thumbQueue = thumbQueue.then(async () => {
    let made = 0;
    for (const p of todo) {
      try {
        const res = await fetch(p.url, { mode: "cors" });
        if (!res.ok) continue;
        const thumb = await makeThumb(await res.blob());
        const r = await api("photo.thumb", { id: p.id });
        if (r.url) { await putFile(r.url, thumb, "image/jpeg", r.cache); await api("photo.thumb", { id: p.id, done: true }); }
        made++;
      } catch { /* не вышло — останется оригинал */ }
    }
    // Тихо обновляем альбом, если он открыт и ничего не загружается
    if (made && !albums[album].busy) loadPhotos(album);
  });
}

async function uploadPhotos(album, files) {
  const A = albums[album];
  A.busy = true;
  renderPhotos(album);
  let done = 0;
  const errors = [];
  for (const [i, file] of files.entries()) {
    $(`#${album}Body [data-ph-status]`).textContent = `Загружаю ${i + 1} из ${files.length}…`;
    try {
      const blob = await prepareImage(file);
      const type = blob.type || "image/jpeg";
      const { id, url, thumbUrl, cache } = await api("photo.upload", { type, album });
      await putFile(url, blob, type, cache);
      // Миниатюра для сетки: не получилось — не страшно, покажем оригинал
      if (thumbUrl) await makeThumb(blob).then((t) => putFile(thumbUrl, t, "image/jpeg", cache)).catch(() => {});
      A.state = await api("photo.add", { id });
      done++;
    } catch (e) {
      errors.push(`${file.name}: ${e.message}`);
      if (e.status === 429) break;
    }
  }
  A.busy = false;
  if (!errors.length) renderPhotos(album, `✓ Загружено: ${done} ${plural(done, ["фото", "фото", "фото"])}`);
  else renderPhotos(album, `Загружено ${done} из ${files.length}. Не получилось — ${errors.join("; ")}`, true);
}

/* ===== «Угадай, кто это»: детские фото ===== */
let kidsState = null;
let kidsBusy = false;
const kidsLeft = (r, at) => {
  const ms = Math.max(0, at - r.now), h = Math.floor(ms / 3600e3), m = Math.ceil((ms % 3600e3) / 60e3);
  return h ? `${h} ч ${m} мин` : `${m} мин`;
};
async function loadKids() {
  const body = $("#kidsBody");
  if (!kidsState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { kidsState = await api("kids.list"); renderKids(); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}
function renderKids(msg = "", isErr = false) {
  const r = kidsState;
  const cnt = `${r.count} ${plural(r.count, ["фото", "фото", "фото"])}`;
  $("#kidsInfo").textContent = r.phase === "upload"
    ? `Загружено ${cnt}. Фото откроются всем ${KIDS_DAY} декабря в 00:00.`
    : r.phase === "guess"
      ? `Фото открыты: ${cnt}. Ответы откроются в ${KIDS_REVEAL_TIME} — через ${kidsLeft(r, r.revealAt)}.`
      : `Ответы открыты! В игре было ${cnt}.`;
  const canUpload = r.phase === "upload" || (r.phase === "guess" && !r.mine);
  const canDelete = r.phase === "upload" && r.mine;
  const status = `<p class="${isErr ? "error" : "ok"}" role="status" id="kidsStatus">${msg}</p>`;
  const myPanel = r.phase === "reveal" ? (msg ? `<section class="panel">${status}</section>` : "") : `
    <section class="panel upload-panel">
      ${r.mine ? `<div class="kids-mine"><img src="${esc(r.mine.url)}" alt="Ваше детское фото">
        <div><b>Ваше фото загружено ✓</b>
          <p class="muted small">${r.phase === "upload" ? `Его никто не увидит до ${KIDS_DAY} декабря.` : "Коллеги угадывают, чьё оно 🙂"}</p>
          ${canDelete ? `<div class="btns">
            <label class="btn secondary ${kidsBusy ? "busy" : ""}">Заменить<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" id="kidsInput" hidden ${kidsBusy ? "disabled" : ""}></label>
            <button class="btn secondary" id="kidsDel">Удалить</button></div>` : ""}
        </div></div>`
      : canUpload ? `<label class="btn upload ${kidsBusy ? "busy" : ""}">${kidsBusy ? "⏳ Загрузка…" : "⬆️ Загрузить своё детское фото"}
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" id="kidsInput" hidden ${kidsBusy ? "disabled" : ""}></label>
        <p class="muted small">Одно фото с новогоднего утренника. ${r.phase === "upload" ? `До ${KIDS_DAY} декабря его можно заменить или удалить.` : "Заменить его потом не получится."}</p>`
      : ""}
      ${status}
    </section>`;

  let main = "";
  if (r.phase === "upload") {
    main = `<p class="muted center">Фото коллег появятся здесь ${KIDS_DAY} декабря в 00:00 🎄</p>
      ${r.uploaders?.length ? `<div class="list-head"><h2>Загрузили</h2><span class="muted small">видно только администратору</span></div>
        <section class="panel">${r.uploaders.map((x) => `<div class="kids-row"><span>${esc(x.name)}</span>
          <button class="btn secondary" data-kid-del="${esc(x.id)}">Удалить</button></div>`).join("")}</section>` : ""}`;
  } else {
    const others = r.photos.filter((p) => !p.mine);
    const done = others.filter((p) => p.guess).length;
    const opts = r.candidates.filter((c) => c.id !== session.user.id);
    const used = new Set(others.map((p) => p.guess).filter(Boolean));
    const head = r.phase === "guess"
      ? `<div class="list-head"><h2>Чьё это фото?</h2><span class="muted small">ваших ответов: ${done} из ${others.length}</span></div>`
      : `<div class="list-head"><h2>Кто есть кто</h2><span class="muted small">вы угадали ${others.filter((p) => p.correct).length} из ${others.length}</span></div>`;
    const cards = r.photos.map((p, i) => {
      const img = `<a href="${esc(p.url)}" target="_blank" rel="noopener"><img src="${esc(p.url)}" alt="Детское фото № ${i + 1}" loading="lazy"></a>
        <span class="k-num">${i + 1}</span>${p.canDelete ? `<button class="ph-del" data-kid-del="${esc(p.id)}" aria-label="Удалить фото">✕</button>` : ""}`;
      if (r.phase === "guess") {
        return `<figure class="${p.mine ? "mine" : ""}">${img}<figcaption>${p.mine ? `<span class="k-owner">Это вы 🙂</span>`
          : `<select data-kid-guess="${esc(p.id)}" class="${p.guess ? "set" : ""}" aria-label="Чьё фото № ${i + 1}">
              <option value="">Кто это?</option>
              ${opts.map((c) => `<option value="${esc(c.id)}" ${c.id === p.guess ? "selected" : ""}>${used.has(c.id) && c.id !== p.guess ? "✓ " : ""}${esc(c.name)}</option>`).join("")}
            </select>`}</figcaption></figure>`;
      }
      const cls = p.mine ? "mine" : p.correct ? "ok" : p.guess ? "bad" : "";
      return `<figure class="${cls}">${img}<figcaption>
        <span class="k-owner">${esc(p.owner)}${p.mine ? " (вы)" : ""}</span>
        ${p.mine ? "" : `<span class="k-guess">${p.correct ? "✅ Вы угадали" : p.guess ? `❌ Вы думали: ${esc(p.guessName || "—")}` : "Вы не угадывали"}</span>`}
        <span class="k-guess">Угадали: ${p.right} ${plural(p.right, ["человек", "человека", "человек"])}</span>
      </figcaption></figure>`;
    }).join("");
    const scores = r.phase === "reveal" && r.scores.length ? `
      <section class="panel"><h2>🏆 Лучшие угадчики</h2><table class="scores">${r.scores.map((s, i) => `
        <tr class="${s.me ? "me" : ""}"><td>${i < 3 && s.right ? ["🥇", "🥈", "🥉"][i] : i + 1}</td><td>${esc(s.name)}${s.me ? " (вы)" : ""}</td><td>${s.right} из ${s.total}</td></tr>`).join("")}
      </table></section>` : "";
    main = scores + (r.photos.length ? `${head}<div class="gallery kids">${cards}</div>` : `<p class="muted center">Детских фото никто не загрузил.</p>`);
  }
  $("#kidsBody").innerHTML = myPanel + main;

  $("#kidsInput")?.addEventListener("change", (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) uploadKid(f);
  });
  $("#kidsDel")?.addEventListener("click", async () => {
    if (!confirm("Удалить ваше детское фото?")) return;
    try { kidsState = await api("kids.delete"); renderKids("Фото удалено"); }
    catch (x) { renderKids(x.message, true); }
  });
  $$("[data-kid-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Удалить это фото из игры?")) return;
    try { kidsState = await api("kids.delete", { id: b.dataset.kidDel }); renderKids("Фото удалено"); }
    catch (x) { renderKids(x.message, true); }
  }));
  $$("[data-kid-guess]").forEach((s) => s.addEventListener("change", async () => {
    s.disabled = true;
    try { kidsState = await api("kids.guess", { id: s.dataset.kidGuess, who: s.value || null }); renderKids(); }
    catch (x) {
      try { kidsState = await api("kids.list"); } catch { /* показываем прежнее состояние */ }
      renderKids(x.message, true);
    }
  }));
}
async function uploadKid(file) {
  kidsBusy = true;
  renderKids("Загружаю…");
  try {
    const blob = await prepareImage(file);
    const type = blob.type || "image/jpeg";
    const { id, url, cache } = await api("kids.upload", { type });
    await putFile(url, blob, type, cache);
    kidsState = await api("kids.add", { id });
    kidsBusy = false;
    renderKids("✓ Фото загружено");
  } catch (e) {
    kidsBusy = false;
    renderKids(`Не получилось: ${e.message}`, true);
  }
}

/* ===== Доска итогов ===== */
let boardState = null;
$("#boardOpenDay").textContent = `${BOARD_DAY} декабря`;
$("#boardRevealDay").textContent = `${BOARD_RESULTS_DAY} декабря, на большом финале,`;
let boardEdit = null;   // id стикера, который правим, или null
const STICKER_COLORS = [["yellow", "Жёлтый"], ["pink", "Розовый"], ["green", "Зелёный"], ["blue", "Голубой"], ["orange", "Оранжевый"], ["violet", "Сиреневый"]];
async function loadBoard() {
  const body = $("#boardBody");
  if (!boardState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { boardState = await api("board.list"); renderBoard(); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}
// Наклон стикера — стабильный по id, чтобы при обновлении доска не «прыгала»
const stickerTilt = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) | 0; return ((Math.abs(h) % 7) - 3) * 0.6; };
function renderBoard(msg = "", isErr = false) {
  const r = boardState;
  const editing = boardEdit ? r.stickers.find((s) => s.id === boardEdit && s.mine) : null;
  if (!editing) boardEdit = null;
  const notYet = r.open === false;
  const canAdd = !notYet && !r.revealed && (editing || r.mine < r.max);
  const color = editing?.color || $("input[name=stColor]:checked")?.value || "yellow";
  const n = r.stickers.length;
  const clapsOut = Number.isFinite(r.clapMax) && (r.clapsUsed || 0) >= r.clapMax;
  const form = canAdd ? `
    <form class="panel sticker-form narrow-panel" id="stickerForm">
      <label for="stickerText"><b>${editing ? "✏️ Правим стикер" : "Чем я горжусь в 2026 году"}</b></label>
      <div class="sticker-edit st-${esc(color)}" id="stickerPreview">
        <textarea id="stickerText" rows="4" maxlength="300" placeholder="Например: запустил первый проект с нейросетью 🚀">${esc(editing?.text || "")}</textarea>
      </div>
      <div class="row between">
        <div class="swatches" role="radiogroup" aria-label="Цвет стикера">
          ${STICKER_COLORS.map(([c, name]) => `<label class="swatch st-${c}" title="${name}"><input type="radio" name="stColor" value="${c}" ${c === color ? "checked" : ""} aria-label="${name}"></label>`).join("")}
        </div>
        <span class="muted small" id="stickerCount"></span>
      </div>
      <p class="muted small">🕶️ Стикер анонимный: автора не увидит никто, даже организатор. Имя откроется, только если стикер соберёт больше всех хлопков.</p>
      <div class="row">
        <button class="btn" id="stickerSave">${editing ? "Сохранить" : "📌 Приклеить стикер"}</button>
        ${editing ? `<button type="button" class="btn secondary" id="stickerCancel">Отмена</button>` : ""}
      </div>
      <p class="${isErr ? "error" : "ok"}" role="status">${msg}</p>
    </form>` : `<section class="panel narrow-panel"><p class="center">${notYet
      ? `📅 Доска откроется <b>${BOARD_DAY} декабря</b> в 00:00 — тогда можно будет клеить стикеры и хлопать.`
      : r.revealed
      ? "🏆 Итоги подведены: доска замерла, автор стикера-победителя открыт."
      : `Вы приклеили ${r.max} стикеров — это максимум. Чтобы добавить новый, измените или снимите один из своих.`}</p>
      ${msg ? `<p class="${isErr ? "error" : "ok"} center" role="status">${msg}</p>` : ""}</section>`;
  const board = n ? `
    <p class="muted center board-stat">На доске ${n} ${plural(n, ["стикер", "стикера", "стикеров"])} от ${r.authors} ${plural(r.authors, ["автора", "авторов", "авторов"])}${r.revealed || !Number.isFinite(r.clapMax) ? ""
      : ` · ваши хлопки: ${r.clapsUsed || 0} из ${r.clapMax}`}</p>
    <div class="board" id="board">${r.stickers.map((s) => `
      <article class="sticker st-${esc(s.color)} ${s.mine ? "mine" : ""} ${s.winner ? "winner" : ""}" style="--tilt:${stickerTilt(s.id)}deg">
        ${s.winner ? `<span class="st-cup" title="${r.revealed ? "Победитель доски" : "Больше всех хлопков"}">🏆</span>` : ""}
        <p class="st-text">${esc(s.text)}</p>
        <div class="st-foot">
          <span class="st-from">— ${s.from ? `<b>${esc(s.from)}</b>` : s.winner ? `автор откроется ${BOARD_RESULTS_DAY} декабря` : "Аноним 🕶️"}${s.mine ? " · ваш" : ""}</span>
          <span class="st-acts">
            ${s.mine && !r.revealed ? `<button type="button" data-st-edit="${esc(s.id)}" aria-label="Изменить" title="Изменить">✏️</button>` : ""}
            ${s.canDelete ? `<button type="button" data-st-del="${esc(s.id)}" aria-label="Снять стикер" title="Снять стикер">✕</button>` : ""}
            <button type="button" class="clap ${s.clapped ? "on" : ""}" ${s.mine || r.revealed || (!s.clapped && clapsOut) ? "disabled" : `data-st-clap="${esc(s.id)}"`}
              aria-pressed="${s.clapped}" title="${s.mine ? "Своему стикеру хлопать нельзя" : s.clapped ? "Снять хлопок"
                : clapsOut ? `Все ${r.clapMax} хлопка отданы — снимите один, чтобы похлопать здесь` : "Похлопать"}">👏 <b>${s.claps || ""}</b></button>
          </span>
        </div>
      </article>`).join("")}</div>`
    : notYet ? "" : `<p class="muted center">Доска пока пустая. Приклейте первый стикер!</p>`;
  $("#boardBody").innerHTML = form + board;

  const ta = $("#stickerText");
  if (ta) {
    const upd = () => { $("#stickerCount").textContent = `${ta.value.length} / 300`; };
    ta.addEventListener("input", upd);
    upd();
    $$("input[name=stColor]").forEach((x) => x.addEventListener("change", () => {
      $("#stickerPreview").className = `sticker-edit st-${x.value}`;
    }));
    if (editing) ta.focus({ preventScroll: true });
    $("#stickerForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      $("#stickerSave").disabled = true;
      const data = { text: ta.value, color: $("input[name=stColor]:checked")?.value };
      const wasEdit = !!boardEdit;
      try {
        boardState = await api(wasEdit ? "board.edit" : "board.add", wasEdit ? { id: boardEdit, ...data } : data);
        boardEdit = null;
        renderBoard(wasEdit ? "✓ Стикер изменён" : "✓ Стикер на доске");
      } catch (x) {
        renderBoard(x.message, true);
        if ($("#stickerText")) $("#stickerText").value = data.text;
      }
    });
    $("#stickerCancel")?.addEventListener("click", () => { boardEdit = null; renderBoard(); });
  }
  $$("[data-st-edit]").forEach((b) => b.addEventListener("click", () => {
    boardEdit = b.dataset.stEdit;
    renderBoard();
    $("#stickerForm")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }));
  $$("[data-st-del]").forEach((b) => b.addEventListener("click", async () => {
    const s = r.stickers.find((x) => x.id === b.dataset.stDel);
    if (!confirm(s?.mine ? "Снять стикер с доски?" : "Снять чужой стикер с доски? Это действие администратора.")) return;
    try { boardState = await api("board.delete", { id: b.dataset.stDel }); renderBoard("Стикер снят"); }
    catch (x) { renderBoard(x.message, true); }
  }));
  $$("[data-st-clap]").forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    try { boardState = await api("board.clap", { id: b.dataset.stClap }); renderBoard(); }
    catch (x) { renderBoard(x.message, true); }
  }));
}

/* ===== «Новогодний стол» к финалу ===== */
// Два раздела: «Сделаю сам» (блюда по категориям, свободные — «Кто возьмёт?») и «Нужно купить» (нужно → беру → куплено)
let feastState = null;
let feastForm = null;   // открытая форма: { kind, id? } — id, если правим позицию
let feastMsg = { text: "", err: false };
const FEAST_CAT = Object.fromEntries(FEAST_CATS.map((c) => [c.id, c]));
const feastNorm = (t) => String(t || "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
const feastWhat = (x) => esc(x.title) + (x.qty ? ` <span class="muted">· ${esc(x.qty)}</span>` : "");
$("#feastRules").innerHTML = `<li><b>Сделаю сам</b> — добавьте блюдо, которое принесёте, или возьмите свободное из программы финала («Кто возьмёт?»).</li>
  <li><b>Нужно купить</b> — нажмите «Куплю я», чтобы никто не купил то же самое, а после покупки отметьте «Купил ✓».</li>
  <li>Свою позицию можно изменить или удалить, от взятой — отказаться. Список открыт до <b>${FEAST_DAY} декабря, ${FEAST_LOCK}</b>.</li>
  <li>Накануне финала придёт напоминание: что вы обещали принести.</li>`;
// Короткая сводка для карточки дня и плитки
function feastSummary() {
  const s = feastState?.stats;
  if (!s) return "";
  return `${s.cook} ${plural(s.cook, ["блюдо", "блюда", "блюд"])}${s.cookFree ? ` (свободно ${s.cookFree})` : ""} · куплено ${s.bought} из ${s.buy}`;
}
const feastMine = () => (feastState?.my || []).map((x) => x.title + (x.qty ? ` (${x.qty})` : "") + (x.done ? " ✓" : "")).join(", ");
const feastStatusHtml = (day) => (day.link === "feast" && API ? `<p class="s-mail" data-feast-status ${feastState ? "" : "hidden"}></p>` : "");
function renderFeastLinks() {
  $$("[data-feast-status]").forEach((el) => {
    if (!feastState) { el.hidden = true; return; }
    const mine = feastMine();
    el.innerHTML = `🥗 ${esc(feastSummary())}<br>${mine ? `Вы обещали: ${esc(mine)}` : "Вы пока ничего не взяли — загляните в «Стол»"}`;
    el.hidden = false;
  });
}
async function loadFeast() {
  const body = $("#feastBody");
  if (!feastState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { feastState = await api("feast.get"); renderFeast(); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}
function feastFormHtml(kind) {
  const f = feastForm?.kind === kind ? feastForm : null;
  if (!f) return "";
  const x = f.id ? feastState.items.find((i) => i.id === f.id) : null;
  const cook = kind === "cook";
  return `<form class="feast-form" data-f-form="${kind}">
    <b>${x ? "✏️ Правим" : cook ? "Моё блюдо" : "Что нужно купить"}</b>
    <input name="title" maxlength="80" required placeholder="${cook ? "Например: селёдка под шубой" : "Например: хлеб"}" value="${esc(x?.title || "")}" aria-label="Название">
    <select name="cat" aria-label="Категория">${(cook ? FEAST_CATS : FEAST_BUY_CATS).map((c) => `<option value="${c.id}" ${(x?.cat || (cook ? "salad" : "other")) === c.id ? "selected" : ""}>${c.emoji} ${esc(c.name)}</option>`).join("")}</select>
    <input name="qty" maxlength="40" placeholder="${cook ? "На сколько человек (по желанию)" : "Сколько: 2 батона, 3 кг…"}" value="${esc(x?.qty || "")}" aria-label="Количество">
    <input name="note" maxlength="120" placeholder="${cook ? "Комментарий: без мяса, острое…" : "Комментарий (по желанию)"}" value="${esc(x?.note || "")}" aria-label="Комментарий">
    ${x ? "" : `<label class="check"><input type="checkbox" name="take" ${cook ? "checked" : ""}> ${cook ? "Приготовлю сам(а)" : "Куплю сам(а)"}</label>`}
    <div class="row"><button class="btn">${x ? "Сохранить" : "Добавить"}</button><button type="button" class="btn secondary" data-f-act="cancel">Отмена</button></div>
  </form>`;
}
function feastActs(x, can) {
  const ed = can && x.canEdit ? `<button type="button" class="f-ico" data-f-act="edit" data-id="${esc(x.id)}" title="Изменить" aria-label="Изменить">✏️</button>
    <button type="button" class="f-ico" data-f-act="del" data-id="${esc(x.id)}" title="Удалить" aria-label="Удалить">✕</button>` : "";
  let who;
  if (x.kind === "cook") {
    who = x.takenByMe ? `<span class="f-who me">Вы готовите</span>${can ? `<button type="button" class="f-btn ghost" data-f-act="drop" data-id="${esc(x.id)}">Отказаться</button>` : ""}`
      : x.taker ? `<span class="f-who">${esc(x.taker)}</span>`
      : can ? `<button type="button" class="f-btn" data-f-act="take" data-id="${esc(x.id)}">🙋 Возьму</button>` : `<span class="f-who free">никто не взял</span>`;
  } else if (x.done) {
    who = `<span class="f-who ${x.takenByMe ? "me" : ""}">купил(а) ${x.takenByMe ? "вы" : esc(x.taker)}</span>${can && x.takenByMe ? `<button type="button" class="f-btn ghost" data-f-act="undone" data-id="${esc(x.id)}">Не куплено</button>` : ""}`;
  } else if (x.takenByMe) {
    who = can ? `<button type="button" class="f-btn" data-f-act="done" data-id="${esc(x.id)}">Купил ✓</button><button type="button" class="f-btn ghost" data-f-act="drop" data-id="${esc(x.id)}">Отказаться</button>` : `<span class="f-who me">покупаете вы</span>`;
  } else if (x.taker) {
    who = `<span class="f-who">берёт ${esc(x.taker)}</span>`;
  } else {
    who = can ? `<button type="button" class="f-btn" data-f-act="take" data-id="${esc(x.id)}">🛒 Куплю я</button>` : `<span class="f-who free">никто не взял</span>`;
  }
  return `<div class="f-acts">${who}${ed}</div>`;
}
function feastRow(x, can) {
  const mark = x.kind === "buy" ? `<span class="f-mark" aria-hidden="true">${x.done ? "☑" : x.taker ? "◐" : "☐"}</span>` : "";
  return `<li class="f-item ${x.done ? "done" : ""} ${x.taker ? "" : "free"} ${x.takenByMe ? "me" : ""}">
    ${mark}<div class="f-main"><span class="f-title">${feastWhat(x)}</span>
      ${x.note ? `<span class="muted small">${esc(x.note)}</span>` : ""}</div>
    ${feastActs(x, can)}</li>`;
}
function renderFeast() {
  const r = feastState, can = !r.locked || !!r.admin;
  const cook = r.items.filter((x) => x.kind === "cook"), buy = r.items.filter((x) => x.kind === "buy");
  // В покупках сначала свободное, потом взятое, внизу купленное
  const rank = (x) => (x.done ? 2 : x.taker ? 1 : 0);
  buy.sort((a, b) => rank(a) - rank(b));
  const mine = r.my || [];
  const y = window.scrollY;
  $("#feastBody").innerHTML = `
    ${r.locked ? `<section class="panel"><p class="center">🔒 Список закрыт в ${FEAST_LOCK} ${FEAST_DAY} декабря — финал начался. Приятного аппетита!${r.admin ? " (Администратор может править.)" : ""}</p></section>` : ""}
    ${mine.length ? `<section class="panel feast-my"><b>🎒 Вы обещали принести</b>
      <ul>${mine.map((x) => `<li>${x.kind === "buy" ? (x.done ? "☑" : "🛒") : "🍳"} ${feastWhat(x)}</li>`).join("")}</ul></section>` : ""}
    ${feastMsg.text ? `<p class="${feastMsg.err ? "error" : "ok"} center" role="status">${esc(feastMsg.text)}</p>` : ""}
    <section class="panel feast-sec">
      <div class="row between"><h3>🍳 Сделаю сам</h3>${can && feastForm?.kind !== "cook" ? `<button type="button" class="round" data-f-act="new" data-kind="cook">＋ Моё блюдо</button>` : ""}</div>
      <p class="muted small">${cook.length} ${plural(cook.length, ["блюдо", "блюда", "блюд"])}${r.stats.cookFree ? ` · ждут хозяина: ${r.stats.cookFree}` : ""}</p>
      ${feastFormHtml("cook")}
      ${FEAST_CATS.map((c) => {
        const list = cook.filter((x) => x.cat === c.id);
        return `<div class="f-cat"><h4>${c.emoji} ${esc(c.name)} <span class="muted">${list.length || ""}</span></h4>
          ${list.length ? `<ul class="f-list">${list.map((x) => feastRow(x, can)).join("")}</ul>` : `<p class="muted small f-empty">Пока ничего${can ? " — может, вы?" : ""}</p>`}</div>`;
      }).join("")}
    </section>
    <section class="panel feast-sec">
      <div class="row between"><h3>🛒 Нужно купить</h3>${can && feastForm?.kind !== "buy" ? `<button type="button" class="round" data-f-act="new" data-kind="buy">＋ Добавить</button>` : ""}</div>
      <p class="muted small">Куплено ${r.stats.bought} из ${r.stats.buy}${r.stats.buyFree ? ` · никто не взял: ${r.stats.buyFree}` : ""}</p>
      <div class="bar"><span style="width:${r.stats.buy ? Math.round((r.stats.bought / r.stats.buy) * 100) : 0}%"></span></div>
      ${feastFormHtml("buy")}
      ${FEAST_BUY_CATS.map((c) => {
        const list = buy.filter((x) => (x.cat || "other") === c.id);
        return `<div class="f-cat"><h4>${c.emoji} ${esc(c.name)} <span class="muted">${list.length || ""}</span></h4>
          ${list.length ? `<ul class="f-list">${list.map((x) => feastRow(x, can)).join("")}</ul>` : `<p class="muted small f-empty">Пока ничего</p>`}</div>`;
      }).join("")}
    </section>`;
  feastMsg = { text: "", err: false };
  window.scrollTo({ top: y, behavior: "instant" });
  const inp = $("#feastBody [data-f-form] input[name=title]");
  if (inp) inp.focus({ preventScroll: true });
}
async function feastCall(action, data, okText) {
  try { feastState = await api(action, data); feastMsg = { text: okText || "", err: false }; return true; }
  catch (e) { feastMsg = { text: e.message, err: true }; return false; }
  finally { renderFeast(); renderTiles(); }
}
$("#feastBody").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-f-act]");
  if (!b || !feastState) return;
  const act = b.dataset.fAct, id = b.dataset.id;
  const x = id ? feastState.items.find((i) => i.id === id) : null;
  if (act === "new") { feastForm = { kind: b.dataset.kind }; renderFeast(); return; }
  if (act === "cancel") { feastForm = null; renderFeast(); return; }
  if (act === "edit") { feastForm = { kind: x.kind, id }; renderFeast(); $("#feastBody [data-f-form]")?.scrollIntoView({ behavior: touch ? "instant" : "smooth", block: touch ? "start" : "center" }); return; }
  if (act === "del" && !confirm(`Удалить «${x?.title}» из списка?${x && !x.mine ? " Это действие администратора." : ""}`)) return;
  b.disabled = true;
  if (act === "take") await feastCall("feast.take", { id }, x.kind === "cook" ? `✓ «${x.title}» готовите вы` : `✓ «${x.title}» покупаете вы`);
  else if (act === "drop") await feastCall("feast.drop", { id }, `Вы отказались от «${x.title}» — позиция снова свободна`);
  else if (act === "done") await feastCall("feast.done", { id, done: true }, `☑ «${x.title}» куплено, спасибо!`);
  else if (act === "undone") await feastCall("feast.done", { id, done: false });
  else if (act === "del") await feastCall("feast.delete", { id }, "Позиция удалена");
});
$("#feastBody").addEventListener("submit", async (e) => {
  const form = e.target.closest("[data-f-form]");
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.fForm, fd = new FormData(form);
  const data = { kind, title: fd.get("title"), cat: fd.get("cat") || undefined, qty: fd.get("qty"), note: fd.get("note"), take: fd.get("take") === "on" };
  const editId = feastForm?.id;
  if (!editId) {
    const twin = feastState.items.find((i) => i.kind === kind && feastNorm(i.title) === feastNorm(data.title));
    if (twin && !confirm(`«${twin.title}» уже есть в списке${twin.taker ? ` (${twin.kind === "cook" ? "готовит" : "берёт"} ${twin.taker})` : ""}. Добавить ещё одно?`)) return;
  }
  form.querySelector("button.btn").disabled = true;
  const ok = await feastCall(editId ? "feast.edit" : "feast.add", editId ? { id: editId, ...data } : data, editId ? "✓ Сохранено" : `✓ «${String(data.title).trim()}» в списке`);
  if (ok) { feastForm = null; renderFeast(); }
  else {
    // Ошибка: форма перерисовалась — вернём введённое
    const f = $("#feastBody [data-f-form]");
    if (f) for (const k of ["title", "qty", "note"]) f.elements[k].value = data[k] || "";
  }
});

/* ===== «Рифмоплёт»: общее стихотворение ===== */
let rhymeState = null;
let rhymeEditing = false;
$("#rhymeRules").innerHTML = `<li>Пишем с <b>${RHYME_DAY}</b> по <b>${RHYME_OPEN_DAY - 1} декабря</b> включительно. Первую строку уже придумали за вас.</li>
  <li>Следующую строку можно добавить, когда после вашей появятся <b>${RHYME_GAP} новые строки</b> от коллег.</li>
  <li>Свою строку можно исправить или убрать, пока её никто не продолжил.</li>
  <li>Целиком стихотворение откроется всем <b>${RHYME_OPEN_DAY} декабря</b> и прозвучит на большом финале. Авторов строк не показываем.</li>`;
async function loadRhyme() {
  const body = $("#rhymeBody");
  if (!rhymeState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { rhymeState = await api("rhyme.get"); renderRhyme(); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}
// Администратору (с 29 декабря, вместе со всеми) — кнопка «убрать неуместную строку»
const rhymeLines = (lines) => lines.map((l) => `<p class="rhyme-line${l.mine ? " mine" : ""}"><span class="rn">${l.n}</span>${esc(l.text)}${l.id ? ` <button class="rhyme-x" data-rhyme-del="${esc(l.id)}" title="Убрать строку (администратор)" aria-label="Убрать строку">✕</button>` : ""}</p>`).join("");
function renderRhyme(msg = "", isErr = false) {
  const r = rhymeState;
  const body = $("#rhymeBody");
  const lines = `${r.count} ${plural(r.count, ["строка", "строки", "строк"])}`;
  $("#rhymeInfo").textContent = r.state === "soon" ? `«Рифмоплёт» начнётся ${RHYME_DAY} декабря.`
    : `В стихотворении уже ${lines}${r.authors ? ` от ${r.authors} ${plural(r.authors, ["автора", "авторов", "авторов"])}` : ""}.`;
  const status = msg ? `<p class="${isErr ? "error" : "ok"} center" role="status">${esc(msg)}</p>` : "";
  let main;
  if (r.state === "soon") {
    main = `<section class="panel center"><p>⏳ Первая строка ждёт продолжения с <b>${RHYME_DAY} декабря</b>.</p></section>`;
  } else if (r.state === "reveal") {
    main = `<section class="rhyme-paper"><h2>📜 Наше стихотворение · ${lines}</h2>${rhymeLines(r.lines)}
      ${r.my ? `<p class="muted small">Ваши строки подсвечены — их видите только вы.</p>` : ""}</section>`;
  } else if (r.lastMine) {
    main = `<section class="rhyme-paper">
      <h2>Ваша строка — последняя</h2>
      <p class="rhyme-dots">· · ·</p>
      ${rhymeEditing ? `<form id="rhymeForm" class="kompl-form">
          <input id="rhymeText" maxlength="${r.max}" value="${esc(r.last)}" aria-label="Ваша строка" autocomplete="off">
          <div class="row"><button class="btn">Сохранить</button><button type="button" class="btn secondary" id="rhymeCancel">Отмена</button></div>
        </form>`
      : `<p class="rhyme-line mine">${esc(r.last)}</p>
        <p class="muted small">Ждём, пока коллеги её продолжат. Пока этого не случилось, строку можно исправить или убрать.</p>
        <div class="row"><button class="btn secondary" id="rhymeEdit">✏️ Исправить</button><button class="btn secondary" id="rhymeDel">Убрать</button></div>`}
    </section>`;
  } else if (r.wait) {
    const done = RHYME_GAP - r.wait;
    main = `<section class="panel center">
      <p class="ok">✓ Ваша строка уже в стихотворении${r.my > 1 ? ` (строк от вас: ${r.my})` : ""}</p>
      <div class="rhyme-wait" aria-hidden="true">${Array.from({ length: RHYME_GAP }, (_, i) => `<span class="${i < done ? "on" : ""}">✍️</span>`).join("")}</div>
      <p>Добавить ещё одну можно, когда коллеги напишут ещё <b>${r.wait} ${plural(r.wait, ["строку", "строки", "строк"])}</b>. Мы пришлём уведомление, когда подойдёт ваша очередь.</p>
    </section>`;
  } else {
    main = `<form class="rhyme-paper" id="rhymeForm">
      <h2>${r.count === 1 ? "Начало стихотворения" : "Предыдущая строка"}</h2>
      ${r.count > 1 ? `<p class="rhyme-dots">· · ·</p>` : ""}
      <p class="rhyme-line">${esc(r.last)}</p>
      <input id="rhymeText" maxlength="${r.max}" placeholder="Ваша строка-продолжение…" aria-label="Ваша строка" autocomplete="off">
      <div class="row between"><span class="muted small">Одна строка, до ${r.max} символов</span><span class="muted small" id="rhymeCount"></span></div>
      <button class="btn">✍️ Добавить строку</button>
    </form>`;
  }
  body.innerHTML = status + main;

  const inp = $("#rhymeText");
  if (inp) {
    const cnt = $("#rhymeCount");
    const upd = () => { if (cnt) cnt.textContent = `${inp.value.length} / ${r.max}`; };
    inp.addEventListener("input", upd); upd();
    if (rhymeEditing) inp.focus({ preventScroll: true });
    $("#rhymeForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = inp.value, wasEdit = rhymeEditing;
      e.target.querySelector("button").disabled = true;
      try {
        rhymeState = await api(wasEdit ? "rhyme.edit" : "rhyme.add", { text });
        rhymeEditing = false;
        renderRhyme(wasEdit ? "✓ Строка исправлена" : "✓ Строка добавлена в стихотворение");
      } catch (x) {
        // Пока писали, стихотворение могло измениться — берём свежее состояние, но текст не теряем
        try { rhymeState = await api("rhyme.get"); } catch { /* покажем старое */ }
        if (!rhymeState.lastMine) rhymeEditing = false;
        renderRhyme(x.message, true);
        if ($("#rhymeText")) $("#rhymeText").value = text;
      }
    });
  }
  $("#rhymeEdit")?.addEventListener("click", () => { rhymeEditing = true; renderRhyme(); });
  $("#rhymeCancel")?.addEventListener("click", () => { rhymeEditing = false; renderRhyme(); });
  $("#rhymeDel")?.addEventListener("click", async () => {
    if (!confirm("Убрать вашу строку из стихотворения?")) return;
    try { rhymeState = await api("rhyme.delete"); renderRhyme("Строка убрана"); }
    catch (x) { renderRhyme(x.message, true); }
  });
  $$("[data-rhyme-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Убрать эту строку из стихотворения? Это действие администратора.")) return;
    try { rhymeState = await api("rhyme.delete", { id: b.dataset.rhymeDel }); renderRhyme("Строка убрана"); }
    catch (x) { renderRhyme(x.message, true); }
  }));
}

/* ===== Ящик Деда Мороза ===== */
let mailState = null;
async function loadMail() {
  const body = $("#mailBody");
  if (!mailState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { mailState = await api("letter.get"); renderMail(); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}
let mailEdit = null; // id письма, которое сейчас правим
const letterDate = (t) => new Date(t).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
function letterFormHtml(l, msg, isErr) {
  return `<form class="letter-form" id="letterForm" data-id="${l ? esc(l.id) : ""}">
      <label for="letterText"><b>${l ? "Правка письма" : "Дорогой Дедушка Мороз!"}</b></label>
      <textarea id="letterText" rows="8" maxlength="2000" placeholder="В 2027 году я хочу…">${esc(l?.text || "")}</textarea>
      <div class="row between"><label class="check"><input type="checkbox" id="letterSigned" ${l?.signed ? "checked" : ""}> Подписать письмо моим именем</label>
        <span class="muted small" id="letterCount"></span></div>
      <p class="muted small">Без подписи письмо зачитают анонимно. До финала его не видит никто, кроме вас.</p>
      <div class="row">
        <button class="btn" id="letterSave">${l ? "Сохранить изменения" : "📮 Отправить письмо"}</button>
        ${l ? `<button type="button" class="btn secondary" id="letterCancel">Отмена</button>` : ""}
      </div>
      <p class="${isErr ? "error" : "ok"}" role="status">${msg}</p>
    </form>`;
}
function renderMail(msg = "", isErr = false) {
  const r = mailState;
  const body = $("#mailBody");
  $("#mailInfo").textContent = r.open
    ? `Ящик открыт! В нём ${r.count} ${plural(r.count, ["письмо", "письма", "писем"])}.`
    : `В ящике уже ${r.count} ${plural(r.count, ["письмо", "письма", "писем"])}. Письма можно изменить или удалить до ${LETTERS_OPEN_DAY - 1} декабря включительно.`;
  renderMailLinks();
  if (r.open) {
    body.innerHTML = r.letters.length ? r.letters.map((l) => `
      <article class="panel letter ${l.mine ? "mine" : ""}">
        <p class="l-num">Письмо № ${l.n}${l.mine ? " · ваше" : ""}</p>
        <p class="l-text">${esc(l.text)}</p>
        <p class="l-from">— ${l.from ? esc(l.from) : "Аноним"}</p>
        ${l.reply ? `<details class="l-reply"${l.mine ? " open" : ""}><summary>🎅 Ответ Деда Мороза</summary><p>${esc(l.reply)}</p></details>` : ""}
      </article>`).join("") : `<p class="muted center">В этом году писем не было.</p>`;
    return;
  }
  const mine = r.mine || (r.my ? [r.my] : []);
  if (mailEdit && !mine.some((l) => l.id === mailEdit)) mailEdit = null;
  const many = mine.length > 1;
  body.innerHTML = mine.map((l, i) => `
    <article class="panel letter mine" data-letter="${esc(l.id)}">
      ${l.id === mailEdit ? letterFormHtml(l, msg, isErr) : `
      <p class="l-num">✉️ ${many ? `Письмо ${i + 1}` : "Ваше письмо"} · ${letterDate(l.at)} · ${l.signed ? "с подписью" : "анонимно"}</p>
      <p class="l-text">${esc(l.text)}</p>
      <div class="row">
        <button type="button" class="btn secondary" data-letter-edit="${esc(l.id)}">Изменить</button>
        <button type="button" class="btn secondary" data-letter-del="${esc(l.id)}">Удалить</button>
      </div>`}
      ${l.pending ? `<div class="santa-reply" data-reply="wait">
        <p class="l-num">⏳ Ожидаю ответа от Деда Мороза</p>
        <p class="muted small">Дед Мороз разбирает почту раз в пару часов. Загляните в ящик чуть позже.</p>
      </div>` : ""}
      ${l.reply ? `<div class="santa-reply" data-reply="ok">
        <p class="l-num">🎅 Ответ Деда Мороза</p>
        <p class="l-text">${esc(l.reply)}</p>
      </div>` : ""}
    </article>`).join("")
    + (mine.some((l) => l.reply) ? `<p class="muted small center">Ответы увидят все вместе с письмами ${LETTERS_OPEN_DAY} декабря. Измените письмо — и Дед Мороз ответит заново.</p>` : "")
    + (mailEdit ? "" : mine.length >= (r.max || 10)
      ? `<p class="muted center">Писем уже ${mine.length} — это максимум. Можно изменить или удалить одно из них.</p>`
      : `<section class="panel letter" id="letterNew">${mine.length ? `<p class="l-num">✉️ Написать ещё письмо</p>` : ""}${letterFormHtml(null, mailEdit ? "" : msg, isErr)}</section>`);
  const ta = $("#letterText");
  if (ta) {
    const upd = () => { $("#letterCount").textContent = `${ta.value.length} / 2000`; };
    ta.addEventListener("input", upd);
    upd();
    $("#letterForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      $("#letterSave").disabled = true;
      const id = $("#letterForm").dataset.id || undefined;
      const before = new Set(mine.map((l) => l.id));
      try {
        mailState = await api("letter.set", { id, text: ta.value, signed: $("#letterSigned").checked });
        mailEdit = null;
        const l = (mailState.mine || []).find((x) => (id ? x.id === id : !before.has(x.id)));
        renderMail(l?.reply ? "✓ Письмо в ящике. Дед Мороз уже ответил 👆" : "✓ Письмо в ящике. Ожидаю ответа от Деда Мороза 👆");
        if (l) document.querySelector(`[data-letter="${CSS.escape(l.id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
        renderTiles();
      } catch (x) {
        const t = ta.value, sg = $("#letterSigned").checked;
        renderMail(x.message, true);
        if ($("#letterText")) { $("#letterText").value = t; $("#letterSigned").checked = sg; }
      }
    });
    $("#letterCancel")?.addEventListener("click", () => { mailEdit = null; renderMail(); });
  }
  $$("[data-letter-edit]").forEach((b) => b.addEventListener("click", () => {
    mailEdit = b.dataset.letterEdit; renderMail();
    $("#letterText")?.focus();
  }));
  $$("[data-letter-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Удалить это письмо из ящика?")) return;
    try { mailState = await api("letter.delete", { id: b.dataset.letterDel }); renderMail("Письмо удалено"); renderTiles(); }
    catch (x) { renderMail(x.message, true); }
  }));
  // Переход с карточки дня: к последнему ответу или к форме нового письма
  const focus = mailFocus; mailFocus = null;
  if (focus) requestAnimationFrame(() => {
    const el = focus === "reply" ? [...$$('#mailBody [data-reply="ok"]')].pop() : $("#letterNew");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

/* ===== Комплимент по жребию ===== */
let komplState = null;
let komplEdit = null; // id коллеги, чей комплимент сейчас правим
let komplBusy = false;
// Какие полученные комплименты уже прочитаны (на этом устройстве) — новые подсвечиваем
const komplSeen = () => new Set(store.get("aiict-kompl-seen", []));
const komplNew = () => { const seen = komplSeen(); return (komplState?.received || []).filter((c) => !seen.has(c.id)); };
async function loadKompl() {
  const body = $("#komplBody");
  if (!komplState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { komplState = await api("kompl.get"); renderKompl(); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}
const komplForm = (to, text, label, extra = "") => `
  <form class="kompl-form" data-to="${esc(to)}">
    <textarea rows="4" maxlength="1000" placeholder="Например: с тобой любая задача решается легче, а день становится добрее…" aria-label="${esc(label)}">${esc(text || "")}</textarea>
    <div class="row between"><span class="muted small">Без подписи — коллега не узнает, что это вы</span><span class="muted small kf-count"></span></div>
    <div class="row"><button class="btn">${text ? "Сохранить" : "💌 Отправить комплимент"}</button>${extra}</div>
  </form>`;
function renderKompl(msg = "", isErr = false) {
  const k = komplState;
  const body = $("#komplBody");
  const n = k.received.length;
  $("#komplInfo").textContent = !k.open ? `Жребий откроется ${KOMPL_DAY} декабря в 00:00.`
    : `Коллеги уже написали ${k.total} ${plural(k.total, ["комплимент", "комплимента", "комплиментов"])}.`;
  const status = `<p class="${isErr ? "error" : "ok"} center" role="status">${esc(msg)}</p>`;
  const fresh = new Set(komplNew().map((c) => c.id));
  const received = `<section class="panel kompl-inbox">
      <h2>💌 Комплименты для вас${n ? ` · ${n}` : ""}</h2>
      ${n ? k.received.map((c) => `<article class="kompl-card${fresh.has(c.id) ? " new" : ""}">
          ${fresh.has(c.id) ? `<span class="tag info">новый</span> ` : ""}<span class="tag">${c.must ? "🎩 по жребию" : "✨ по желанию"}</span>
          <p class="l-text">${esc(c.text)}</p><p class="l-from">— кто-то из коллег</p></article>`).join("")
        : `<p class="muted">${k.open ? "Пока комплиментов нет, но они обязательно будут ✨" : "Здесь появятся комплименты, которые напишут вам коллеги."}</p>`}
    </section>`;
  if (!k.open) { body.innerHTML = received; markKomplSeen(); return; }

  let draw;
  if (!k.draw) {
    draw = `<section class="panel kompl-draw center">
      <div class="hat" id="komplHat" aria-hidden="true">🎩</div>
      <p>Нажмите кнопку — и жребий выберет коллегу, которому вы напишете комплимент. Вытянуть можно только один раз.</p>
      <button class="btn wide" id="komplDraw">🎩 Тянуть жребий</button>
    </section>`;
  } else {
    const mine = k.sent.find((c) => c.must);
    const editing = !mine || komplEdit === k.draw.id;
    draw = `<section class="panel kompl-draw">
      <h2>🎩 Ваш жребий</h2>
      <p class="kompl-name">${esc(k.draw.name)}</p>
      ${editing ? `<p class="muted small">${mine ? "Измените комплимент:" : "Напишите этому коллеге тёплый комплимент — это обязательно 🙂"}</p>
        ${komplForm(k.draw.id, mine?.text, "Комплимент по жребию", mine ? `<button type="button" class="btn secondary" data-cancel>Отмена</button>` : "")}`
      : `<p class="ok">✓ Комплимент отправлен</p><p class="l-text">${esc(mine.text)}</p>
        <button class="btn secondary" data-edit="${esc(k.draw.id)}">✏️ Изменить</button>`}
    </section>`;
  }

  let extra = "";
  if (k.mustDone) {
    const opt = k.sent.filter((c) => !c.must);
    const sentTo = new Set(k.sent.map((c) => c.to));
    const free = k.people.filter((p) => !sentTo.has(p.id));
    extra = `<section class="panel kompl-extra">
      <h2>✨ Комплименты по желанию</h2>
      <p class="muted small">Напишите тёплые слова любому коллеге — тоже анонимно. Каждому можно написать один комплимент, его можно изменить или удалить.</p>
      ${opt.map((c) => `<article class="kompl-card sent">
        <p class="kompl-to">Для: <b>${esc(c.name)}</b></p>
        ${komplEdit === c.to ? komplForm(c.to, c.text, `Комплимент для ${c.name}`, `<button type="button" class="btn secondary" data-cancel>Отмена</button>`)
          : `<p class="l-text">${esc(c.text)}</p><div class="row"><button class="btn secondary" data-edit="${esc(c.to)}">✏️ Изменить</button>
            <button class="btn secondary" data-del="${esc(c.to)}">Удалить</button></div>`}
      </article>`).join("")}
      ${free.length ? `<div class="kompl-new">
        <label>Кому
          <select id="komplTo"><option value="">Выберите коллегу…</option>${free.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select>
        </label>
        <div id="komplNewForm"></div>
      </div>` : `<p class="muted">Вы написали комплименты всем коллегам — вот это щедрость! 🎉</p>`}
    </section>`;
  }
  body.innerHTML = status + draw + extra + received;
  markKomplSeen();
  bindKomplForms(body);
  $("#komplDraw")?.addEventListener("click", komplDoDraw);
  $("#komplTo")?.addEventListener("change", (e) => {
    const box = $("#komplNewForm");
    box.innerHTML = e.target.value ? komplForm(e.target.value, "", "Комплимент") : "";
    bindKomplForms(box);
    box.querySelector("textarea")?.focus();
  });
  body.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => { komplEdit = b.dataset.edit; renderKompl(); }));
  body.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", () => { komplEdit = null; renderKompl(); }));
  body.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Удалить этот комплимент?")) return;
    try { komplState = await api("kompl.delete", { to: b.dataset.del }); renderKompl("Комплимент удалён"); }
    catch (x) { renderKompl(x.message, true); }
  }));
}
// Отмечаем полученные комплименты прочитанными, когда раздел открыт
function markKomplSeen() {
  if (currentView !== "kompl" || !komplState) return;
  store.set("aiict-kompl-seen", [...new Set([...komplSeen(), ...komplState.received.map((c) => c.id)])]);
}
function bindKomplForms(root) {
  root.querySelectorAll(".kompl-form").forEach((f) => {
    const ta = f.querySelector("textarea"), cnt = f.querySelector(".kf-count");
    const upd = () => { cnt.textContent = `${ta.value.length} / 1000`; };
    ta.addEventListener("input", upd);
    upd();
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (komplBusy) return;
      komplBusy = true;
      f.querySelector("button:not([type])").disabled = true;
      const first = !komplState.mustDone;
      try {
        komplState = await api("kompl.send", { to: f.dataset.to, text: ta.value });
        komplEdit = null;
        renderKompl(first ? "✓ Комплимент отправлен! Теперь можно порадовать и других коллег 👇" : "✓ Комплимент отправлен");
      } catch (x) {
        const text = ta.value;
        renderKompl(x.message, true);
        const again = [...$("#komplBody").querySelectorAll(".kompl-form")].find((g) => g.dataset.to === f.dataset.to);
        if (again) again.querySelector("textarea").value = text;
      } finally { komplBusy = false; }
    });
  });
}
async function komplDoDraw() {
  if (komplBusy) return;
  komplBusy = true;
  const btn = $("#komplDraw");
  btn.disabled = true;
  btn.textContent = "Тянем жребий…";
  $("#komplHat")?.classList.add("shake");
  try {
    // Небольшая пауза для интриги, пока шляпа трясётся
    const [res] = await Promise.all([api("kompl.draw"), new Promise((r) => setTimeout(r, 1400))]);
    komplState = res;
    komplBusy = false;
    renderKompl(`Жребий выпал! Вы пишете комплимент: ${res.draw.name} 🎉`);
    $(".kompl-form textarea")?.focus();
  } catch (x) { komplBusy = false; renderKompl(x.message, true); }
}

/* ===== Бюджет праздника ===== */
// Суммы приходят в копейках; показываем «1 234,50 ₽» (копейки — только если они есть)
const rub = (k) => (k / 100).toLocaleString("ru-RU", { minimumFractionDigits: k % 100 ? 2 : 0, maximumFractionDigits: 2 }) + " ₽";
const rubInput = (k) => (k % 100 ? (k / 100).toFixed(2).replace(".", ",") : String(k / 100));
const budgetDate = (t) => new Date(t).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
let budgetState = null;
let budgetEditId = null;
async function loadBudget() {
  const body = $("#budgetBody");
  if (!budgetState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { budgetState = await api("budget.list"); renderBudget(); }
  catch (e) { if (!budgetState) body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; else renderBudget(e.message, true); }
}
function renderBudget(msg = "", isErr = false, keep = null) {
  const b = budgetState, n = b.items.length;
  const edit = budgetEditId && b.items.find((e) => e.id === budgetEditId);
  if (!edit) budgetEditId = null;
  const val = keep || (edit ? { amount: rubInput(edit.amount), text: edit.text } : { amount: "", text: "" });
  $("#budgetBody").innerHTML = `
    <section class="panel budget-total">
      <span class="muted">Потрачено всего</span>
      <b>${rub(b.total)}</b>
      <span class="muted small">${n ? `${n} ${plural(n, ["трата", "траты", "трат"])} · ${b.people.length} ${plural(b.people.length, ["участник", "участника", "участников"])}` : "Пока ничего не внесено"}</span>
    </section>
    <form class="panel budget-form" id="budgetForm" novalidate>
      <b>${edit ? "Исправить трату" : "Внести трату"}</b>
      <div class="budget-fields">
        <label>Сумма, ₽
          <input id="bAmount" inputmode="decimal" autocomplete="off" placeholder="1500" value="${esc(val.amount)}" required>
        </label>
        <label>Что купили
          <input id="bText" maxlength="${b.maxText}" autocomplete="off" placeholder="Например, мандарины и гирлянда" value="${esc(val.text)}" required>
        </label>
      </div>
      <div class="row">
        <button class="btn" id="bSave">${edit ? "Сохранить" : "➕ Добавить"}</button>
        ${edit ? `<button type="button" class="btn secondary" id="bCancel">Отмена</button>` : ""}
      </div>
      <p class="${isErr ? "error" : "ok"}" role="status">${esc(msg)}</p>
    </form>
    ${b.people.length > 1 ? `<details class="panel budget-people">
      <summary>Кто сколько потратил</summary>
      <ul>${b.people.map((p) => `<li class="${p.me ? "mine" : ""}"><span>${esc(p.name)}${p.me ? " (вы)" : ""}</span><b>${rub(p.sum)}</b></li>`).join("")}</ul>
    </details>` : ""}
    <div class="list-head"><h2>Все траты</h2></div>
    ${n ? `<ul class="budget-list">${b.items.map((e) => `
      <li class="panel budget-item${e.mine ? " mine" : ""}${e.id === budgetEditId ? " editing" : ""}">
        <div>
          <p class="s-title">${esc(e.text)}</p>
          <p class="s-meta muted">${esc(e.name)}${e.mine ? " (вы)" : ""} · ${budgetDate(e.at)}</p>
        </div>
        <b class="b-sum">${rub(e.amount)}</b>
        ${e.canEdit ? `<div class="s-actions">
          <button class="s-del" data-bedit="${esc(e.id)}" aria-label="Исправить: ${esc(e.text)}" title="Исправить">✏️</button>
          <button class="s-del" data-bdel="${esc(e.id)}" aria-label="Удалить: ${esc(e.text)}" title="Удалить">✕</button>
        </div>` : ""}
      </li>`).join("")}</ul>` : `<p class="muted center">Трат пока нет. Внесите первую!</p>`}`;

  $("#budgetForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const amount = $("#bAmount").value.trim(), text = $("#bText").value.trim();
    if (!amount) { renderBudget("Укажите сумму", true, { amount, text }); return $("#bAmount").focus(); }
    if (!text) { renderBudget("Напишите, что купили", true, { amount, text }); return $("#bText").focus(); }
    $("#bSave").disabled = true;
    const wasEdit = budgetEditId;
    try {
      budgetState = await api(wasEdit ? "budget.edit" : "budget.add", { id: wasEdit || undefined, amount, text });
      budgetEditId = null;
      renderBudget(wasEdit ? "✓ Сохранено" : "✓ Трата добавлена");
    } catch (x) { renderBudget(x.message, true, { amount, text }); }
  });
  $("#bCancel")?.addEventListener("click", () => { budgetEditId = null; renderBudget(); });
  $$("[data-bedit]").forEach((btn) => btn.addEventListener("click", () => {
    budgetEditId = btn.dataset.bedit;
    renderBudget();
    $("#budgetForm").scrollIntoView({ behavior: "smooth", block: "center" });
    $("#bAmount").focus({ preventScroll: true });
  }));
  $$("[data-bdel]").forEach((btn) => btn.addEventListener("click", async () => {
    const e = b.items.find((x) => x.id === btn.dataset.bdel);
    if (!confirm(`Удалить трату «${e.text}» на ${rub(e.amount)}?${e.mine ? "" : " Это чужая запись — действие администратора."}`)) return;
    try {
      budgetState = await api("budget.delete", { id: e.id });
      if (budgetEditId === e.id) budgetEditId = null;
      renderBudget("Трата удалена");
    } catch (x) { renderBudget(x.message, true); }
  }));
}

/* ===== Общий чат ===== */
let chatMsgs = [];
let chatLast = null;
let chatTimer = null;
let chatBusy = false;
let chatRx = null;      // курсор журнала реакций
let chatReply = null;   // сообщение, на которое отвечаем
let chatActive = null;  // сообщение с открытой панелью действий
const REACTIONS = ["👍", "❤️", "😂", "🎉", "🎄", "😮", "🔥"];
const fmtTime = (ts) => new Date(ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
const fmtDay = (ts) => new Date(ts).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });

async function fetchChat() {
  if (!session || chatBusy) return;
  chatBusy = true;
  try {
    const r = await api("chat.list", chatLast ? { after: chatLast, rxAfter: chatRx ?? "" } : {});
    if (r.rx != null) chatRx = r.rx;
    const known = new Set(chatMsgs.map((m) => m.id));
    const fresh = r.messages.filter((m) => !known.has(m.id));
    let changed = false;
    for (const [id, x] of Object.entries(r.reactions || {}))
      changed = (x.deleted ? removeMsg(id) : applyReactions(id, x.v, x.list)) || changed;
    if (fresh.length) {
      chatMsgs.push(...fresh);
      chatMsgs = chatMsgs.slice(-300);
      chatLast = chatMsgs[chatMsgs.length - 1].id;
      changed = true;
    }
    if (currentView === "chat" && (changed || !chatMsgs.length)) renderChat();
    updateBadge();
  } catch { /* повторим при следующем опросе */ }
  finally { chatBusy = false; }
}
// Новое состояние реакций принимаем, только если оно новее известного (опрос может повторять старые)
function applyReactions(id, v, list) {
  const m = chatMsgs.find((x) => x.id === id);
  if (!m || v <= (m.rv || 0)) return false;
  m.rv = v;
  m.reactions = list;
  return true;
}
function removeMsg(id) {
  const n = chatMsgs.length;
  chatMsgs = chatMsgs.filter((m) => m.id !== id);
  if (chatActive === id) chatActive = null;
  if (chatReply?.id === id) setReply(null);
  return chatMsgs.length !== n;
}
const rxNames = (r) => r.names.length > 5 ? r.names.slice(0, 5).join(", ") + ` и ещё ${r.names.length - 5}` : r.names.join(", ");
function renderChat() {
  const list = $("#chatList");
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const myId = session.user.id;
  let lastDay = "";
  list.innerHTML = chatMsgs.length ? chatMsgs.map((m, i) => {
    const day = fmtDay(m.ts);
    const sep = day !== lastDay ? `<div class="chat-day">${day}</div>` : "";
    lastDay = day;
    const me = m.uid === myId;
    const reply = m.reply ? `<button type="button" class="m-reply" data-goto="${esc(m.reply.id)}">
      <b>${m.reply.uid === myId ? "Вы" : esc(m.reply.name)}</b><span>${esc(m.reply.text)}</span></button>` : "";
    const rx = (m.reactions || []).length ? `<div class="m-rx">${m.reactions.map((r) =>
      `<button type="button" class="rx ${r.uids.includes(myId) ? "mine" : ""}" data-e="${r.e}" title="${esc(rxNames(r))}">${r.e}<i>${r.uids.length}</i></button>`).join("")}</div>` : "";
    return `${sep}<div class="msg ${me ? "me" : ""} ${i === 0 ? "m-first" : ""} ${m.id === chatActive ? "active" : ""}" data-id="${esc(m.id)}">
      <div class="m-actions" role="toolbar" aria-label="Действия с сообщением">
        ${REACTIONS.map((e) => `<button type="button" class="ma-e" data-e="${e}" aria-label="Реакция ${e}">${e}</button>`).join("")}
        <button type="button" class="ma-more" aria-label="Другие смайлики" title="Другие смайлики">＋</button>
        <button type="button" class="ma-reply" aria-label="Ответить" title="Ответить">↩</button>
        ${me || session.user.admin ? `<button type="button" class="ma-del" aria-label="Удалить" title="Удалить">🗑</button>` : ""}
      </div>
      ${me ? "" : `<div class="m-name">${esc(m.name)}</div>`}
      ${reply}<div class="m-text">${esc(m.text)}</div>${rx}<div class="m-time">${fmtTime(m.ts)}</div></div>`;
  }).join("") : `<p class="muted center">Сообщений пока нет. Напишите первым! 👋</p>`;
  if (nearBottom || !list.dataset.init) { list.scrollTop = list.scrollHeight; list.dataset.init = "1"; }
  markChatSeen();
}
function markChatSeen() {
  if (chatMsgs.length) store.set("aiict-chat-seen", chatMsgs[chatMsgs.length - 1].id);
  updateBadge();
}
function updateBadge() {
  const seen = store.get("aiict-chat-seen", "");
  const n = currentView === "chat" ? 0 : chatMsgs.filter((m) => m.id > seen && m.uid !== session?.user?.id).length;
  $$(".badge").forEach((b) => { b.hidden = !n; b.textContent = n > 99 ? "99+" : n; });
  // Плитка чата на главной: число новых или последнее сообщение
  const last = chatMsgs[chatMsgs.length - 1];
  if (last) {
    $("#tChat").textContent = n ? `${n} ${plural(n, ["новое сообщение", "новых сообщения", "новых сообщений"])}`
      : `${last.name.split(" ")[0]}: ${last.text}`;
  }
  $(".t-chat").classList.toggle("todo", n > 0);
}
function scheduleChat() {
  clearTimeout(chatTimer);
  if (!session) return;
  chatTimer = setTimeout(async () => {
    if (!document.hidden) await fetchChat();
    scheduleChat();
  }, currentView === "chat" ? 4000 : 30000);
}
function startChat() { if (API) { fetchChat(); scheduleChat(); } }
function stopChat() {
  clearTimeout(chatTimer); chatMsgs = []; chatLast = null; chatRx = null; chatActive = null; setReply(null); closeEmoji();
  $("#chatList").innerHTML = ""; delete $("#chatList").dataset.init;
}
function openChat() {
  renderChat();
  fetchChat();
  scheduleChat();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !session) return;
  fetchChat();
  if (currentView === "calendar") loadTiles(); // например, пришёл ответ Деда Мороза
});

const chatInput = $("#chatInput");

// Ответ на сообщение
function setReply(m) {
  chatReply = m;
  $("#chatReply").hidden = !m;
  if (!m) return;
  $("#chatReplyName").textContent = m.uid === session?.user?.id ? "Вы" : m.name;
  $("#chatReplyText").textContent = m.text;
  chatInput.focus();
}
$("#chatReplyCancel").addEventListener("click", () => { setReply(null); chatInput.focus(); });

function setActive(id) {
  chatActive = id;
  $$("#chatList .msg.active").forEach((el) => el.classList.remove("active"));
  if (id) $(`#chatList .msg[data-id="${CSS.escape(id)}"]`)?.classList.add("active");
}
async function react(id, emoji) {
  setActive(null);
  try {
    const r = await api("chat.react", { id, emoji });
    if (applyReactions(r.id, r.rv, r.reactions)) renderChat();
  } catch (x) { alert(x.message); }
}
async function deleteMsg(id) {
  const m = chatMsgs.find((x) => x.id === id);
  if (!m || !confirm(`Удалить сообщение?\n\n«${m.text.length > 80 ? m.text.slice(0, 79) + "…" : m.text}»`)) return;
  try {
    await api("chat.delete", { id });
    removeMsg(id);
    renderChat();
  } catch (x) { alert(x.message); }
}
$("#chatList").addEventListener("click", (e) => {
  const msgEl = e.target.closest(".msg");
  const id = msgEl?.dataset.id;
  const goto = e.target.closest(".m-reply");
  if (goto) {
    const el = $(`#chatList .msg[data-id="${CSS.escape(goto.dataset.goto)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
    }
    return;
  }
  const btn = e.target.closest(".rx, .ma-e");
  if (btn) return react(id, btn.dataset.e);
  if (e.target.closest(".ma-more")) { setActive(null); return openEmoji(id); }
  if (e.target.closest(".ma-reply")) { setActive(null); return setReply(chatMsgs.find((m) => m.id === id)); }
  if (e.target.closest(".ma-del")) { setActive(null); return deleteMsg(id); }
  // Нажатие на сообщение открывает панель реакций и ответа (на телефоне; на компьютере она видна при наведении)
  if (msgEl && !getSelection().toString()) setActive(chatActive === id ? null : id);
  else setActive(null);
});
$("#chatList").addEventListener("dblclick", (e) => {
  const id = e.target.closest(".msg")?.dataset.id;
  if (id && !e.target.closest("button")) { getSelection().removeAllRanges(); setActive(null); setReply(chatMsgs.find((m) => m.id === id)); }
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || currentView !== "chat") return;
  if (!$("#emojiPanel").hidden) closeEmoji();
  else if (chatActive) setActive(null);
  else if (chatReply) setReply(null);
});

/* Панель смайликов: вставка в сообщение (emojiFor = null) или реакция на сообщение (emojiFor = id) */
const EMOJI = window.AIICT_EMOJI || [];
const touch = matchMedia("(pointer: coarse)").matches;
let emojiFor = null;
let emojiTab = null;
const recentEmoji = () => store.get("aiict-emoji-recent", []);
function rememberEmoji(e) { store.set("aiict-emoji-recent", [e, ...recentEmoji().filter((x) => x !== e)].slice(0, 32)); }
function renderEmojiTabs() {
  const tabs = [{ icon: "🕘", name: "Недавние", id: "recent" }, ...EMOJI.map((c, i) => ({ ...c, id: String(i) }))];
  $("#emojiTabs").innerHTML = tabs.map((t) =>
    `<button type="button" role="tab" data-tab="${t.id}" aria-selected="${t.id === emojiTab}" title="${esc(t.name)}">${t.icon}</button>`).join("");
}
function renderEmojiGrid() {
  const list = emojiTab === "recent" ? recentEmoji() : EMOJI[+emojiTab].list.split(" ");
  $("#emojiGrid").innerHTML = list.length
    ? list.map((e) => `<button type="button" data-e="${e}">${e}</button>`).join("")
    : `<p class="muted center">Здесь появятся смайлики, которые вы используете</p>`;
  $("#emojiGrid").scrollTop = 0;
}
function openEmoji(forId = null) {
  emojiFor = forId;
  emojiTab = emojiTab ?? (recentEmoji().length ? "recent" : "0");
  $("#emojiTitle").textContent = forId ? "Реакция на сообщение" : "Смайлики";
  renderEmojiTabs();
  renderEmojiGrid();
  $("#emojiPanel").hidden = false;
  $("#emojiBtn").classList.toggle("on", !forId);
  // На телефоне не держим клавиатуру открытой — иначе она закроет панель
  if (touch) chatInput.blur();
}
function closeEmoji() { $("#emojiPanel").hidden = true; $("#emojiBtn").classList.remove("on"); emojiFor = null; }
function insertEmoji(e) {
  const start = chatInput.selectionStart ?? chatInput.value.length, end = chatInput.selectionEnd ?? start;
  if (chatInput.value.length + e.length > chatInput.maxLength) return;
  chatInput.setRangeText(e, start, end, "end");
  chatInput.dispatchEvent(new Event("input"));
  if (!touch) chatInput.focus();
}
$("#emojiBtn").addEventListener("click", () => {
  if (!$("#emojiPanel").hidden && !emojiFor) { closeEmoji(); chatInput.focus(); } else openEmoji(null);
});
$("#emojiClose").addEventListener("click", closeEmoji);
$("#emojiTabs").addEventListener("click", (e) => {
  const t = e.target.closest("[data-tab]");
  if (!t) return;
  emojiTab = t.dataset.tab;
  renderEmojiTabs();
  renderEmojiGrid();
});
$("#emojiGrid").addEventListener("click", (e) => {
  const b = e.target.closest("[data-e]");
  if (!b) return;
  rememberEmoji(b.dataset.e);
  if (emojiFor) { const id = emojiFor; closeEmoji(); react(id, b.dataset.e); }
  else insertEmoji(b.dataset.e);
});
// Клавиатура на телефоне и панель смайликов не показываются одновременно
chatInput.addEventListener("focus", () => { if (touch && !$("#emojiPanel").hidden) closeEmoji(); });
document.addEventListener("click", (e) => {
  // Перерисованная кнопка вкладки уже не в документе — такой клик не считается «мимо панели»
  if (!$("#emojiPanel").hidden && e.target.isConnected && !e.target.closest("#emojiPanel, #emojiBtn, .ma-more")) closeEmoji();
});
// Высота чата = видимая часть экрана ниже шапки (шапка бывает разной высоты: меню в 1–2 строки,
// плашка пользователя), минус нижняя панель на телефоне — чтобы строка ввода всегда была видна.
// С открытой клавиатурой на телефоне чат закрепляется точно по видимой области: iPhone сдвигает страницу
// под клавиатуру по-своему, и без этого строка ввода уезжала, а на экране оставался пустой фон.
function fitChat() {
  if (currentView !== "chat") return;
  const box = $(".chat");
  const vv = window.visualViewport;
  if (vv && document.body.classList.contains("kb")) {
    const list = $("#chatList");
    const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    box.classList.add("pinned");
    box.style.top = Math.max(0, vv.offsetTop) + "px";
    box.style.height = Math.floor(vv.height) + "px";
    if (atEnd) list.scrollTop = list.scrollHeight;
    return;
  }
  if (box.classList.contains("pinned")) { box.classList.remove("pinned"); box.style.top = ""; window.scrollTo(0, 0); }
  const vh = window.visualViewport ? visualViewport.height : innerHeight;
  const top = box.getBoundingClientRect().top + scrollY;
  const bar = $(".tabbar");
  const barH = bar && getComputedStyle(bar).display !== "none" ? bar.offsetHeight : 0;
  box.style.height = Math.max(320, Math.floor(vh - top - barH - 16)) + "px";
}
addEventListener("resize", fitChat);
window.visualViewport?.addEventListener("resize", fitChat);

/* ===== Экранная клавиатура на телефоне =====
   Пока открыта клавиатура: прячем нижнюю панель (она всплывала над клавиатурой и закрывала поле), убираем
   нижние отступы под неё (из-за них iPhone прокручивал страницу в пустоту) и следим, чтобы поле было видно. */
const KB_NO = /^(checkbox|radio|button|submit|reset|file|range|color|image|hidden)$/i;
const isTextField = (el) => !!el && (el.tagName === "TEXTAREA" || el.isContentEditable || (el.tagName === "INPUT" && !KB_NO.test(el.type)));
let kbTouching = false; // палец на экране — человек сам листает страницу, не мешаем
function keepFieldVisible() {
  const vv = window.visualViewport, el = document.activeElement;
  if (!vv || kbTouching || !document.body.classList.contains("kb") || !isTextField(el) || el.closest(".chat.pinned")) return;
  // Видимая область — над клавиатурой. Если iPhone не уменьшил высоту видимой области (бывает в режиме
  // «на экране Домой»), считаем «безопасной» верхнюю половину экрана.
  const r = el.getBoundingClientRect(), top = Math.max(0, vv.offsetTop);
  const h = vv.height < innerHeight * 0.85 ? vv.height : innerHeight * 0.5;
  const bottom = top + h;
  // Поле и так видно — ничего не двигаем (иначе страница дёргается при каждом изменении клавиатуры)
  if (r.top >= top + 4 && r.bottom <= bottom - 4) return;
  const delta = r.top - top - Math.min(90, Math.max(8, (h - r.height) / 3));
  if (Math.abs(delta) > 4) window.scrollBy({ top: delta, behavior: "instant" });
}
// Фокус на выпадающем списке (например, категория блюда) тоже не закрывает «режим клавиатуры»:
// иначе снимался запас под страницей и она прыгала между полями формы
const keepsKb = (el) => isTextField(el) || (!!el && el.tagName === "SELECT");
let kbTimer = null, vvTimer = null;
if (touch) {
  document.addEventListener("focusin", (e) => {
    if (!isTextField(e.target)) return;
    clearTimeout(kbTimer);
    document.body.classList.add("kb");
    fitChat();
    // Клавиатура выезжает с анимацией, а iPhone сам двигает страницу — поправляем после него
    for (const ms of [350, 700]) setTimeout(keepFieldVisible, ms);
  });
  document.addEventListener("focusout", () => {
    clearTimeout(kbTimer);
    // Переход между полями — клавиатура не закрывается
    kbTimer = setTimeout(() => {
      if (keepsKb(document.activeElement)) return;
      document.body.classList.remove("kb");
      fitChat();
    }, 150);
  });
  addEventListener("touchstart", () => { kbTouching = true; }, { passive: true });
  const untouch = () => { kbTouching = false; };
  addEventListener("touchend", untouch, { passive: true });
  addEventListener("touchcancel", untouch, { passive: true });
  // Высота видимой области меняется много раз подряд (анимация клавиатуры, панель подсказок над ней) —
  // поправляем один раз, когда всё успокоится
  window.visualViewport?.addEventListener("resize", () => { clearTimeout(vvTimer); vvTimer = setTimeout(keepFieldVisible, 250); });
  window.visualViewport?.addEventListener("scroll", fitChat);
}
chatInput.addEventListener("input", () => {
  chatInput.style.height = "auto";
  chatInput.style.height = Math.min(chatInput.scrollHeight, 140) + "px";
});
chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !matchMedia("(pointer: coarse)").matches) {
    e.preventDefault();
    $("#chatForm").requestSubmit();
  }
});
$("#chatForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  const btn = $("#chatForm .send");
  btn.disabled = true;
  const sentAt = Date.now();
  try {
    try {
      await api("chat.send", { text, ...(chatReply ? { replyTo: chatReply.id } : {}) });
    } catch (x) {
      // Ответ мог не дойти, хотя сообщение сохранено: проверяем чат, прежде чем пугать ошибкой
      if (x.status && x.status < 500) throw x;
      for (let i = 0; chatBusy && i < 50; i++) await new Promise((r) => setTimeout(r, 200));
      await fetchChat();
      const mine = (m) => m.uid === session?.user?.id && m.text === text && m.ts > sentAt - 60000;
      if (!chatMsgs.some(mine)) throw new ApiError(x.status ? "Сервер не ответил, сообщение не отправлено. Попробуйте ещё раз" : x.message, x.status);
    }
    chatInput.value = "";
    setReply(null);
    closeEmoji();
    chatInput.style.height = "auto";
    $("#chatList").dataset.init = "";
    await fetchChat();
    $("#chatList").scrollTop = $("#chatList").scrollHeight;
  } catch (x) {
    alert(x.message);
  } finally {
    btn.disabled = false;
    chatInput.focus();
  }
});

/* ===== Профиль и push-уведомления ===== */
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const b64ToBytes = (b64) => {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
async function currentSub() {
  if (!pushSupported) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
async function renderProfile() {
  const u = session.user;
  $("#profAvatar").textContent = initials(u);
  $("#profName").textContent = u.name;
  const must = !!u.mustChange;
  $("#pinPanel").classList.toggle("attention", must);
  $("#pinOldLabel").hidden = must;
  $("#pinHint").textContent = must
    ? "🔑 Вы вошли с временным PIN-кодом от администратора. Придумайте свой — с ним будете входить дальше."
    : "Смените PIN-код, если кто-то мог его узнать.";
  $("#pushChat").checked = store.get("aiict-push-chat", false);
  const status = $("#pushStatus");
  const on = $("#pushOn"), off = $("#pushOff");
  if (!pushSupported) {
    status.textContent = isIos && !standalone
      ? "Чтобы получать уведомления на iPhone, сначала установите приложение: «Поделиться» → «На экран „Домой“», затем откройте его с главного экрана."
      : "Этот браузер не поддерживает push-уведомления.";
    on.hidden = true; off.hidden = true;
    return;
  }
  const sub = await currentSub();
  if (Notification.permission === "denied") {
    status.textContent = "Уведомления запрещены в настройках браузера или телефона. Разрешите их для этого сайта и вернитесь сюда.";
    on.hidden = true; off.hidden = true;
  } else if (sub && Notification.permission === "granted") {
    status.textContent = "✅ Уведомления включены на этом устройстве.";
    on.hidden = true; off.hidden = false;
  } else {
    status.textContent = "Уведомления на этом устройстве выключены.";
    on.hidden = false; off.hidden = true;
  }
}
async function enablePush() {
  const status = $("#pushStatus");
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { status.textContent = "Без разрешения уведомления не придут."; return; }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { vapidPublicKey } = await api("config");
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidPublicKey) });
    }
    await api("push.subscribe", { sub: sub.toJSON(), chat: $("#pushChat").checked });
  } catch (e) {
    status.textContent = "Не удалось включить уведомления: " + e.message;
    return;
  }
  renderProfile();
}
async function disablePush(silent) {
  const sub = await currentSub();
  if (sub) {
    await api("push.unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
  if (!silent) renderProfile();
}
// После входа привязываем подписку устройства к текущему пользователю
async function refreshPushBinding() {
  if (!pushSupported || Notification.permission !== "granted") return;
  const sub = await currentSub().catch(() => null);
  if (!sub) return;
  // Настройку «о чате» берём с сервера: локальное хранилище могло очиститься
  const r = await api("push.subscribe", { sub: sub.toJSON() }).catch(() => null);
  if (r && typeof r.chat === "boolean") { store.set("aiict-push-chat", r.chat); const cb = $("#pushChat"); if (cb) cb.checked = r.chat; }
}
$("#pinForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget, msg = $("#pinMsg");
  const must = !!session.user.mustChange;
  const old = f.old.value.trim(), pin = f.pin.value.trim();
  msg.className = "error";
  if (!must && !/^\d{4,6}$/.test(old)) return (msg.textContent = "Введите текущий PIN-код"), f.old.focus();
  if (!/^\d{6}$/.test(pin)) return (msg.textContent = "Новый PIN-код — ровно 6 цифр"), f.pin.focus();
  if (pin !== f.pin2.value.trim()) return (msg.textContent = "PIN-коды не совпадают"), f.pin2.focus();
  $("#pinSave").disabled = true;
  try {
    const r = await api("pin.change", { old, pin });
    const wasTemp = must;
    session.user = r.user;
    saveSession();
    f.reset();
    renderProfile();
    msg.className = "ok";
    msg.textContent = "✓ PIN-код изменён. Входите с ним на других устройствах";
    const saved = store.get("aiict-passkey", null);
    if (wasTemp && (!saved || saved.uid !== session.user.id)) offerBiometrics();
  } catch (x) { msg.textContent = x.message; }
  finally { $("#pinSave").disabled = false; }
});
$("#pushOn").addEventListener("click", enablePush);
$("#pushOff").addEventListener("click", () => disablePush(false));
$("#pushChat").addEventListener("change", async (e) => {
  store.set("aiict-push-chat", e.target.checked);
  const sub = await currentSub();
  if (sub) api("push.subscribe", { sub: sub.toJSON(), chat: e.target.checked }).catch(() => {});
});

/* ===== Администрирование ===== */
let adminState = null;
const fmtDate = (ts) => (ts ? new Date(ts).toLocaleDateString("ru-RU", { day: "numeric", month: "long" }) : "");
async function loadAdmin() {
  const body = $("#adminBody");
  if (!adminState) body.innerHTML = `<p class="muted center">Загрузка…</p>`;
  try { adminState = await api("admin.users"); renderAdmin(); }
  catch (e) { body.innerHTML = `<p class="error center">${esc(e.message)}</p>`; }
}
function renderAdmin() {
  const all = adminState.users;
  const norm = (x) => x.toLowerCase().replace(/ё/g, "е");
  const q = norm($("#adminSearch").value.trim());
  const list = q ? all.filter((u) => norm(u.name).includes(q)) : all;
  $("#adminCount").textContent = `Зарегистрировано: ${all.length} · проголосовали: ${all.filter((u) => u.voted).length} · написали письмо: ${all.filter((u) => u.letter).length} · комплимент по жребию: ${all.filter((u) => u.kompl).length} · «Оскар»: ${all.filter((u) => u.oscar).length}`;
  const me = session.user.id;
  const reqRow = (r, rejected) => `
    <div class="panel u-row">
      <div>
        <div class="u-name">${esc(r.name)}</div>
        <div class="u-meta">
          ${rejected ? `<span class="tag warn">отклонена${r.decidedAt ? ` ${fmtDate(r.decidedAt)}` : ""}</span>` : `<span class="tag info">ждёт решения</span>`}
          ${r.at ? `<span class="tag">заявка ${fmtDate(r.at)}</span>` : ""}
          ${rejected && r.reason ? `<span class="tag">причина: ${esc(r.reason)}</span>` : ""}
        </div>
      </div>
      <div class="row">
        <button class="btn" data-r="approve" data-id="${esc(r.id)}">✓ Одобрить</button>
        ${rejected ? `<button class="btn secondary" data-r="drop" data-id="${esc(r.id)}">Убрать</button>`
          : `<button class="btn danger-btn" data-r="reject" data-id="${esc(r.id)}">Отклонить</button>`}
      </div>
    </div>`;
  const pend = adminState.pending || [], rej = adminState.rejected || [];
  $("#adminRequests").innerHTML = (pend.length
    ? `<h3 class="admin-h">Заявки на регистрацию: ${pend.length}</h3>${pend.map((r) => reqRow(r, false)).join("")}`
    : `<p class="muted small">Новых заявок на регистрацию нет.</p>`)
    + (rej.length ? `<details class="admin-rejected"><summary class="muted small">Отклонённые заявки: ${rej.length}</summary>${rej.map((r) => reqRow(r, true)).join("")}</details>` : "");
  $("#adminBody").innerHTML = list.length ? list.map((u) => `
    <div class="panel u-row">
      <div>
        <div class="u-name">${esc(u.name)}${u.id === me ? ` <span class="muted small">(вы)</span>` : ""}</div>
        <div class="u-meta">
          ${u.admin ? `<span class="tag info">администратор</span>` : ""}
          ${u.mustChange ? `<span class="tag info">временный PIN</span>` : ""}
          ${u.voted ? `<span class="tag">🗳️ голосовал(а)</span>` : ""}
          ${u.letter ? `<span class="tag">✉️ письмо</span>` : ""}
          ${u.kompl ? `<span class="tag">💌 комплимент</span>` : ""}
          ${u.oscar ? `<span class="tag">🏅 «Оскар»</span>` : ""}
          ${u.at ? `<span class="tag">с ${fmtDate(u.at)}</span>` : ""}
        </div>
      </div>
      <div class="row">
        <button class="btn" data-a="reset" data-id="${esc(u.id)}">🔑 Сбросить PIN</button>
        ${u.id === me ? "" : `<button class="btn danger-btn" data-a="delete" data-id="${esc(u.id)}">Удалить</button>`}
      </div>
    </div>`).join("") : `<p class="muted center">${q ? "Никого не нашлось" : "Пока никто не зарегистрирован"}</p>`;
}
$("#adminSearch").addEventListener("input", () => adminState && renderAdmin());
$("#adminReload").addEventListener("click", () => { $("#adminResult").innerHTML = ""; loadAdmin(); });
$("#adminBody").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-a]");
  if (!b) return;
  const u = adminState.users.find((x) => x.id === b.dataset.id);
  if (!u) return;
  const out = $("#adminResult");
  const isMe = u.id === session.user.id;
  if (b.dataset.a === "reset" && !confirm(`Сбросить PIN-код: ${u.name}?\n\nСтарый PIN перестанет работать, все входы ${isMe ? "(включая этот) " : ""}завершатся.`)) return;
  if (b.dataset.a === "delete" && !confirm(`Удалить пользователя ${u.name}?\n\nВместе с ним удалятся его голоса, письма, фото, стикеры, песни и результаты в конкурсах — победители пересчитаются. Сообщения в чате останутся. Отменить нельзя.`)) return;
  b.disabled = true;
  try {
    if (b.dataset.a === "reset") {
      const r = await api("admin.resetPin", { id: u.id });
      if (isMe) { alert(`Ваш новый временный PIN: ${r.pin}\nЗапомните его — сейчас нужно будет войти заново.`); return signOut(true); }
      out.innerHTML = `<section class="panel pin-card" role="status">
        <p>Временный PIN для <b>${esc(r.name)}</b></p>
        <p class="pin">${esc(r.pin)}</p>
        <p class="muted small">Передайте его лично. При входе человек сам задаст новый PIN.<br>Больше этот PIN нигде показан не будет.</p>
        <button class="btn secondary" id="pinCardClose">Готово</button>
      </section>`;
      $("#pinCardClose").addEventListener("click", () => { out.innerHTML = ""; });
      out.scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (b.dataset.a === "delete") {
      await api("admin.delete", { id: u.id });
      out.innerHTML = `<p class="ok center">✓ ${esc(u.name)} удалён(а)</p>`;
    }
    await loadAdmin();
  } catch (x) {
    out.innerHTML = `<p class="error center">${esc(x.message)}</p>`;
    b.disabled = false;
  }
});

$("#adminRequests").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-r]");
  if (!b) return;
  const all = [...(adminState.pending || []), ...(adminState.rejected || [])];
  const r = all.find((x) => x.id === b.dataset.id);
  if (!r) return;
  const out = $("#adminResult");
  const act = b.dataset.r;
  let reason = "";
  if (act === "reject") {
    reason = prompt(`Отклонить заявку: ${r.name}?\n\nУкажите причину — человек увидит её при попытке войти (можно оставить пустой).`, "");
    if (reason === null) return;
  }
  if (act === "drop" && !confirm(`Убрать отклонённую заявку: ${r.name}?\n\nЧеловек больше не увидит причину отказа и сможет подать заявку заново.`)) return;
  b.disabled = true;
  try {
    if (act === "approve") {
      const res = await api("admin.approve", { id: r.id });
      out.innerHTML = res.pin
        ? `<section class="panel pin-card" role="status">
            <p><b>${esc(res.name)}</b> зарегистрирован(а), но его PIN-код успели занять. Временный PIN:</p>
            <p class="pin">${esc(res.pin)}</p>
            <p class="muted small">Передайте его лично. При входе человек сам задаст новый PIN.</p>
            <button class="btn secondary" id="pinCardClose">Готово</button>
          </section>`
        : `<p class="ok center">✓ ${esc(res.name)}: заявка одобрена, можно входить по своему PIN-коду</p>`;
      $("#pinCardClose")?.addEventListener("click", () => { out.innerHTML = ""; });
    } else if (act === "reject") {
      await api("admin.reject", { id: r.id, reason: reason.trim() });
      out.innerHTML = `<p class="ok center">Заявка ${esc(r.name)} отклонена</p>`;
    } else {
      await api("admin.dropRequest", { id: r.id });
      out.innerHTML = `<p class="ok center">Заявка ${esc(r.name)} убрана</p>`;
    }
    await loadAdmin();
  } catch (x) {
    out.innerHTML = `<p class="error center">${esc(x.message)}</p>`;
    b.disabled = false;
  }
});

/* ===== События интерфейса ===== */
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-open],[data-ics]");
  if (!t) return;
  if (t.dataset.open) openDay(Number(t.dataset.open));
  else if (t.dataset.ics) downloadIcs([DAYS.find((d) => d.d === Number(t.dataset.ics))], `aiict-${t.dataset.ics}-dec.ics`);
});
$("#icsAll").addEventListener("click", () => downloadIcs(DAYS, "aiict-advent-2026.ics"));
$("#sheet").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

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
if (isIos && !standalone && !store.get("aiict-ios-hint", false)) { $("#iosHint").hidden = false; document.body.classList.add("hint-on"); }
$("#iosHintClose").addEventListener("click", () => {
  $("#iosHint").hidden = true;
  document.body.classList.remove("hint-on");
  store.set("aiict-ios-hint", true);
});

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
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

/* ===== Дед Мороз и Снегурочка по очереди проходят по экрану и машут рукой =====
   Раз в 1,5 минуты. Слой не перехватывает клики и фокус (pointer-events: none),
   поэтому пользователь продолжает работать, а поле ввода не теряет фокус. */
function startSantaWalk() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const PERIOD = 90 * 1000;
  const svgDM = `<svg class="dm-svg" viewBox="0 0 200 300" aria-hidden="true">
    <path d="M62 122 Q100 104 138 122 L170 286 Q100 298 30 286 Z" fill="#c62828"/>
    <path d="M62 122 Q100 104 138 122 L146 160 Q100 150 54 160 Z" fill="#b71c1c"/>
    <g fill="none" stroke="#e3ecf7" stroke-width="2.2" stroke-linecap="round" opacity=".85">
      <path d="M52 238v22M41 249h22M44 241l16 16M60 241l-16 16"/><path d="M148 238v22M137 249h22M140 241l16 16M156 241l-16 16"/>
    </g>
    <path d="M28 280 Q100 293 172 280 L174 297 Q100 309 26 297 Z" fill="#fff"/>
    <rect x="92" y="196" width="16" height="92" fill="#fff"/>
    <g class="dm-arm-down">
      <path d="M136 126 Q156 150 162 205 L140 210 Q136 170 122 148 Z" fill="#c62828"/>
      <rect x="140" y="200" width="30" height="13" rx="6.5" fill="#fff" transform="rotate(-6 155 206)"/>
      <ellipse cx="154" cy="222" rx="11" ry="12" fill="#b71c1c"/>
    </g>
    <g class="dm-arm-wave">
      <path d="M70 128 Q44 112 34 66 L56 60 Q62 96 84 112 Z" fill="#c62828"/>
      <rect x="28" y="56" width="32" height="13" rx="6.5" fill="#fff" transform="rotate(-14 44 62)"/>
      <ellipse cx="40" cy="44" rx="12" ry="14" fill="#b71c1c"/>
      <ellipse cx="51" cy="44" rx="4" ry="7" fill="#b71c1c" transform="rotate(30 51 44)"/>
    </g>
    <circle cx="100" cy="88" r="25" fill="#f6c9a8"/>
    <circle cx="86" cy="96" r="6" fill="#f19a9a" opacity=".7"/><circle cx="114" cy="96" r="6" fill="#f19a9a" opacity=".7"/>
    <path d="M70 72 Q72 30 100 28 Q128 30 130 72 Z" fill="#c62828"/>
    <rect x="66" y="60" width="68" height="18" rx="9" fill="#fff"/>
    <g fill="#e3ecf7"><circle cx="100" cy="44" r="4"/><circle cx="88" cy="50" r="2.5"/><circle cx="112" cy="50" r="2.5"/></g>
    <path d="M84 82q6-5 12 0M104 82q6-5 12 0" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/>
    <circle cx="90" cy="89" r="2.4" fill="#2b2b3a"/><circle cx="110" cy="89" r="2.4" fill="#2b2b3a"/>
    <path d="M74 92 Q66 140 82 188 Q92 214 100 216 Q108 214 118 188 Q134 140 126 92 Q114 112 100 110 Q86 112 74 92Z" fill="#fff"/>
    <path d="M86 130q6 20 2 44M100 128v60M114 130q-6 20-2 44" stroke="#dfe7f1" stroke-width="2" fill="none" stroke-linecap="round"/>
    <path d="M100 103 Q86 96 78 108 Q90 110 100 106 Q110 110 122 108 Q114 96 100 103Z" fill="#fff"/>
    <circle cx="100" cy="97" r="5" fill="#e89a82"/>
  </svg>`;
  const phrases = [
    "Привет! 👋 Я просто мимо проходил", "Работаете? Молодцы! Я тоже… иду",
    "Олени на парковке, я на минутку", "Кто тут хорошо себя вёл? 😏",
    "Подарки ещё в пути. Как и я", "Не обращайте внимания, я в отпуске",
    "Шуба тёплая, офис тёплый… жарко! 🥵", "Снегурочка, ау! Не видели её?",
    "Ищу, где тут кофе наливают ☕", "Записываю, кто сколько работает 📝",
    "Мандарины не трогать — посчитаны! 🍊", "Мой посох? Оставил в лифте…",
    "Совещание через 5 минут? Я не успею", "Это не я съел печеньки 🍪",
    "Тише, тише, я незаметный", "А Wi-Fi тут какой? Мне оленям написать",
    "Список желаний проверен дважды ✅", "Борода настоящая, можно не дёргать",
    "Ох уж эти дедлайны… у меня 31-го!",
    "Иду на планёрку к эльфам", "Искусственный интеллект? А подарки он дарит?",
    "Ваш код скомпилировался? Это мой подарок 🎁", "Не забудьте сохранить файл! 💾",
    "Обновите календарь, там сюрприз 📅", "Сосулька на бороде — это стиль",
    "Валенки скрипят? Это не валенки", "Мне бы ваши сроки… у меня одна ночь",
    "Шёл мимо — решил помахать", "Кто-нибудь видел мои сани? Серебристые",
    "Это проверка: все на месте? Отлично!", "Улыбнитесь! Вас снимает скрытая ёлка 🎄",
    "Заряжаю новогоднее настроение 🔋", "Перерыв! Ой, это я себе", "Пишите письма! Я всё читаю 💌",
    "Стараюсь не наследить снегом ❄️", "Ещё немного — и Новый год!", "Не спешите — праздник догонит",
    "Ну что, кто в этом году был лучшим?", "Моя зарплата — в мандаринах",
    "Иду считать снежинки. Одна, две…", "Тут где-то должен быть принтер для писем",
    "Хорошо работаете — подарок толще!", "Тсс… это секретная новогодняя проверка",
    "Шампанское уже в морозилке? Я проверю 🍾", "Глинтвейн — это просто горячий компот для взрослых",
    "Красный нос? Это от мороза. Честно 🍷", "Снегурочка, где мой «эликсир бодрости»?",
    "Оливье без шампанского — просто салат", "Тост первый: за тех, кто доделал отчёт! 🥂",
    "Олени не пьют за рулём. И я не пью… до 31-го", "Под бой курантов загадываю: чтобы не было похмелья",
    "Пробку от шампанского не направлять на начальство!", "Коньяк в шкафу — это вещдок, не трогать",
    "1 января — международный день рассола 🥒", "Кто последний ушёл с корпоратива — тот и Дед Мороз",
    "Глинтвейн согревает лучше любой шубы", "Что было на корпоративе — остаётся в облаке ☁️",
    "Я не шатаюсь, это походка такая праздничная",
    "Лучшее новогоднее пиво — это водка!",
  ];
  const svgSng = `<svg class="dm-svg" viewBox="0 0 160 300" aria-hidden="true">
    <path d="M56 124 Q80 110 104 124 L130 288 Q80 298 30 288 Z" fill="#4a90d9"/>
    <path d="M56 124 Q80 110 104 124 L109 152 Q80 144 51 152 Z" fill="#3d7fc6"/>
    <g fill="none" stroke="#e8f2ff" stroke-width="2" stroke-linecap="round" opacity=".9">
      <path d="M48 240v18M39 249h18M42 243l12 12M54 243l-12 12"/><path d="M112 240v18M103 249h18M106 243l12 12M118 243l-12 12"/>
    </g>
    <path d="M28 282 Q80 293 132 282 L134 297 Q80 308 26 297 Z" fill="#fff"/>
    <rect x="73" y="132" width="14" height="156" fill="#fff"/>
    <g fill="#9cc6f2"><circle cx="80" cy="150" r="2.5"/><circle cx="80" cy="175" r="2.5"/><circle cx="80" cy="200" r="2.5"/><circle cx="80" cy="225" r="2.5"/><circle cx="80" cy="250" r="2.5"/></g>
    <path d="M102 128 Q118 150 120 196 L102 198 Q100 166 90 146 Z" fill="#4a90d9"/>
    <rect x="99" y="190" width="24" height="11" rx="5.5" fill="#fff"/>
    <circle cx="111" cy="208" r="7" fill="#f8d5bd"/>
    <g class="sng-arm-wave">
      <path d="M62 130 Q42 114 34 76 L52 72 Q56 102 72 118 Z" fill="#4a90d9"/>
      <rect x="30" y="66" width="26" height="11" rx="5.5" fill="#fff" transform="rotate(-12 43 71)"/>
      <circle cx="40" cy="58" r="8" fill="#f8d5bd"/>
    </g>
    <g fill="#e6b865">
      <ellipse cx="99" cy="112" rx="8" ry="10"/><ellipse cx="102" cy="128" rx="8" ry="10"/>
      <ellipse cx="104" cy="144" rx="7.5" ry="10"/><ellipse cx="105" cy="160" rx="7" ry="10"/><ellipse cx="105" cy="175" rx="6" ry="9"/>
    </g>
    <path d="M98 186l7-5 7 5-7 5z" fill="#2f6fb8"/>
    <path d="M105 190l-5 14M105 190l5 14" stroke="#2f6fb8" stroke-width="3" stroke-linecap="round"/>
    <circle cx="80" cy="92" r="21" fill="#f8d5bd"/>
    <path d="M59 92 Q60 70 80 68 Q100 70 101 92 Q96 80 80 78 Q64 80 59 92Z" fill="#e6b865"/>
    <circle cx="69" cy="99" r="4.5" fill="#f4a3a8" opacity=".7"/><circle cx="91" cy="99" r="4.5" fill="#f4a3a8" opacity=".7"/>
    <circle cx="72" cy="92" r="2.2" fill="#2b2b3a"/><circle cx="88" cy="92" r="2.2" fill="#2b2b3a"/>
    <path d="M74 103 q6 5 12 0" stroke="#c9566a" stroke-width="2.2" fill="none" stroke-linecap="round"/>
    <path d="M58 80 Q58 36 80 30 Q102 36 102 80 Q92 70 80 70 Q68 70 58 80Z" fill="#2f6fb8"/>
    <path d="M58 80 Q58 36 80 30 Q102 36 102 80" fill="none" stroke="#e8f2ff" stroke-width="3"/>
    <g fill="#fff"><circle cx="66" cy="62" r="2.2"/><circle cx="70" cy="50" r="2.2"/><circle cx="90" cy="50" r="2.2"/><circle cx="94" cy="62" r="2.2"/></g>
    <path d="M80 40l3.5 7.5 8 1-6 5.5 1.5 8-7-4-7 4 1.5-8-6-5.5 8-1z" fill="#e8f2ff"/>
  </svg>`;
  const phrasesSng = [
    "Привет! 👋 Дедушку не видели?", "Дедушка опять потерял посох…", "Я за Дедом Морозом присматриваю 👀",
    "Кто тут самый трудолюбивый? Записываю ✍️", "Не тают? Ой, это я про себя ❄️",
    "Коса настоящая, своя, натуральная!", "Иду проверять, кто написал письмо 💌",
    "Дедушка сказал, что тут угощают мандаринами 🍊", "Улыбнитесь, у вас отлично получается!",
    "Обогреватель не включайте, пожалуйста 🥶", "Я быстренько, только помахать!",
    "Красный нос у Дедушки — от мороза. Ну, почти 🍷", "Спрятала шампанское от Дедушки 🍾",
    "Хороший код — лучший подарок 💻",
    "Не засиживайтесь допоздна! Праздник ждёт", "Снег идёт — настроение растёт ❄️",
    "Эльфы опять всё перепутали в списках 📋", "Ёлку уже нарядили? Проверю 🎄",
    "Мне бы ваш Wi-Fi — Дедушке позвонить 📱", "Дедушка ушёл на планёрку, а я на прогулку",
    "Глинтвейн? Мне безалкогольный, я же растаю!", "Корпоратив скоро — шубку уже погладила ✨",
    "Пишите Дедушке письма, он их правда читает!", "Тсс… это я проверяю, кто хорошо себя вёл",
  ];
  // Колода фраз: перемешана, идём по ней подряд, чтобы не повторяться (и между заходами на сайт)
  function makeDeck(key, list) {
    let deck = [], pos = 0;
    try { const st = JSON.parse(localStorage.getItem(key) || "null"); if (st && st.d.length === list.length) ({ d: deck, p: pos } = st); } catch {}
    return () => {
      if (!deck.length || pos >= deck.length) {
        const last = deck[deck.length - 1];
        deck = list.map((_, i) => i);
        for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
        if (deck[0] === last) deck.push(deck.shift());
        pos = 0;
      }
      const t = list[deck[pos++]];
      try { localStorage.setItem(key, JSON.stringify({ d: deck, p: pos })); } catch {}
      return t;
    };
  }
  const chars = [
    { cls: "", svg: svgDM, next: makeDeck("dmPhrases", phrases) },
    { cls: "sng", svg: svgSng, next: makeDeck("sngPhrases", phrasesSng) },
  ];
  // Чередуем персонажей; очередь помним между заходами на сайт
  let turn = 0;
  try { turn = +localStorage.getItem("walkTurn") || 0; } catch {}
  let busy = false;

  function walk() {
    if (busy || document.hidden) return;
    busy = true;
    const el = document.createElement("div");
    el.className = "dm-walk";
    el.setAttribute("aria-hidden", "true");
    const ch = chars[turn % chars.length];
    turn = (turn + 1) % chars.length;
    try { localStorage.setItem("walkTurn", turn); } catch {}
    if (ch.cls) el.classList.add(ch.cls);
    const ltr = Math.random() < 0.5;
    if (!ltr) el.classList.add("rtl");
    el.innerHTML = `<div class="dm-bubble"></div><div class="dm-body">${ch.svg}</div>`;
    const bubble = el.querySelector(".dm-bubble");
    bubble.textContent = ch.next();
    // За один проход — несколько фраз: новая после каждого «затухания» облачка
    bubble.addEventListener("animationiteration", () => { bubble.textContent = ch.next(); });
    document.body.appendChild(el);
    const w = el.offsetWidth || 110;
    const from = ltr ? -w - 20 : innerWidth + 20;
    const to = ltr ? innerWidth + 20 : -w - 20;
    const duration = Math.max(9000, Math.min(18000, (innerWidth + w) * 11));
    const anim = el.animate(
      [{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }],
      { duration, easing: "linear" });
    const done = () => { el.remove(); busy = false; };
    anim.onfinish = done;
    anim.oncancel = done;
  }

  setTimeout(walk, 15000);       // первый выход вскоре после открытия
  setInterval(walk, PERIOD);     // затем раз в 1,5 минуты, по очереди
}

/* ===== Запуск ===== */
if (!API) $$("[data-api]").forEach((el) => { el.hidden = true; });
document.body.classList.toggle("no-api", !API);
renderCalendar();
renderProgress();
tick();
setInterval(tick, 1000);
startSnow();
startSantaWalk();

if (API) {
  if (session) {
    afterLogin();
    // Проверяем сессию и подтягиваем свежий профиль (отметки с других устройств)
    api("me").then((r) => {
      session.user = r.user;
      saveSession();
      setAdminLinks(r.user.admin);
      if (r.user.mustChange) location.hash = "#profile";
      joined = new Set(r.user.joined);
      renderCalendar();
      renderProgress();
    }).catch(() => {});
  } else {
    showAuth();
  }
} else {
  showView("calendar");
}

/* ===== Обновление жестом «потянуть вниз» ===== */
(function pullToRefresh() {
  const THRESHOLD = 70, MAX = 110;
  const el = document.createElement("div");
  el.className = "ptr";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = '<span class="ptr-icon">↓</span>';
  document.body.appendChild(el);
  const icon = el.firstChild;
  let startY = null, startX = 0, dist = 0, pulling = false, busy = false;

  const scrolledInside = (node) => {
    for (; node && node !== document.body; node = node.parentElement)
      if (node.scrollTop > 0) return true;
    return false;
  };
  const set = (d) => {
    el.style.transform = `translate(-50%, ${d - 50}px)`;
    el.style.opacity = Math.min(1, d / THRESHOLD);
    icon.style.transform = `rotate(${d >= THRESHOLD ? 180 : d * 2}deg)`;
    el.classList.toggle("ready", d >= THRESHOLD);
  };
  const reset = () => {
    el.classList.add("anim");
    set(0);
    setTimeout(() => el.classList.remove("anim"), 250);
  };

  addEventListener("touchstart", (e) => {
    if (busy || e.touches.length !== 1 || scrollY > 0 || document.querySelector("dialog[open]")
      || scrolledInside(e.target)) { startY = null; return; }
    startY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
    dist = 0; pulling = false;
  }, { passive: true });

  addEventListener("touchmove", (e) => {
    if (startY === null) return;
    const dy = e.touches[0].clientY - startY, dx = e.touches[0].clientX - startX;
    if (!pulling) {
      if (dy < 8 || Math.abs(dx) > dy || scrollY > 0) { if (dy < 0 || Math.abs(dx) > 8) startY = null; return; }
      pulling = true;
      el.classList.remove("anim");
    }
    e.preventDefault();
    dist = Math.min(MAX, (dy - 8) * 0.5);
    set(dist);
  }, { passive: false });

  const end = async () => {
    if (startY === null) return;
    startY = null;
    if (!pulling) return;
    pulling = false;
    if (dist < THRESHOLD) { reset(); return; }
    busy = true;
    el.classList.add("anim", "loading");
    set(THRESHOLD);
    try {
      const reg = "serviceWorker" in navigator && await navigator.serviceWorker.getRegistration();
      if (reg) await Promise.race([reg.update(), new Promise((r) => setTimeout(r, 3000))]);
    } catch {}
    location.reload();
  };
  addEventListener("touchend", end);
  addEventListener("touchcancel", () => { if (startY !== null && pulling) reset(); startY = null; pulling = false; });
})();

/* ===== Версия приложения ===== */
document.querySelectorAll("[data-app-version]").forEach((el) => { el.textContent = self.APP_VERSION || "?"; });
