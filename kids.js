"use strict";

/* ===== Игра «Угадай, кто это» ===== */
const API = window.KIDS_API || "";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const store = {
  get(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* хранилище недоступно */ } },
};
const TOKEN_KEY = "aiict-kids-token";
let token = store.get(TOKEN_KEY, null);
let S = null;          // последнее состояние игры с сервера
let busy = false;
let editingName = false;

const photoUrl = (id) => `${API}${API.includes("?") ? "&" : "?"}photo=${id}`;
const fmtTime = (ms) => new Date(ms).toLocaleString("ru-RU",
  { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }) + " мск";
const plural = (n, one, few, many) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};

async function api(body) {
  if (!API) throw new Error("Игра ещё не подключена к серверу");
  let res;
  try {
    // text/plain — «простой» запрос без предварительного CORS-запроса
    res = await fetch(API, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ ...body, token }) });
  } catch {
    throw new Error("Нет связи с сервером игры");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Ошибка сервера (${res.status})`), { status: res.status });
  return data;
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
}

async function refresh() {
  try {
    S = await api({ a: "state" });
    if (token && !S.me) { token = null; store.set(TOKEN_KEY, null); }
    render();
  } catch (e) {
    if (!S) {
      $("#phaseText").textContent = e.message;
      $("#grid").innerHTML = `<p class="muted empty">Не удалось загрузить игру. Попробуйте обновить страницу чуть позже.</p>`;
    }
  }
}

/* ===== Отрисовка ===== */
function render() {
  renderPhase();
  renderMe();
  renderMy();
  renderGrid();
  renderBoard();
}

function renderPhase() {
  const label = { upload: "Собираем фото", guessing: "Угадываем!", revealed: "Ответы открыты" }[S.phase];
  const n = S.photos.length;
  const text = {
    upload: `Уже ${n} ${plural(n, "фото", "фото", "фото")}. Угадывать можно с ${fmtTime(S.guessFrom)}, ответы откроются ${fmtTime(S.revealAt)}.`,
    guessing: `В игре ${n} ${plural(n, "фото", "фото", "фото")}. Ответы откроются ${fmtTime(S.revealAt)} — успейте угадать всех.`,
    revealed: "Игра окончена: под каждым фото подписано, кто на нём. Смотрите, кто стал главным знатоком!",
  }[S.phase];
  $("#phaseLabel").textContent = label;
  $("#phaseText").textContent = text;
}

function renderMe() {
  const el = $("#me");
  if (S.me && !editingName) {
    el.innerHTML = `<p class="me-line">Вы играете как <b>${esc(S.me.name)}</b></p>
      <button class="link-btn" id="renameBtn">Изменить имя</button>`;
    return;
  }
  if (S.phase === "revealed" && !S.me) {
    el.innerHTML = `<p class="muted">Игра уже закончилась, но рейтинг и ответы можно посмотреть.</p>`;
    return;
  }
  el.innerHTML = `<form id="joinForm" class="join">
      <label for="nameInput" class="muted">Как вас зовут? Имя увидят коллеги в списке ответов и рейтинге.</label>
      <input id="nameInput" name="name" required minlength="2" maxlength="40" autocomplete="name"
        placeholder="Например, Мария Иванова" value="${esc(S.me?.name || "")}">
      <button class="btn" type="submit">${S.me ? "Сохранить" : "Играть"}</button>
      ${S.me ? `<button class="btn secondary" type="button" id="cancelRename">Отмена</button>` : ""}
    </form>`;
}

function renderMy() {
  const panel = $("#myPanel");
  panel.hidden = !S.me;
  if (!S.me) return;
  const el = $("#my");
  const mine = S.photos.find((p) => p.mine);
  const closed = S.phase === "revealed";
  if (mine) {
    const stat = mine.guesses
      ? `Вас узнали ${mine.guessed} из ${mine.guesses} ${plural(mine.guesses, "попытки", "попыток", "попыток")}`
      : "Пока никто не пытался угадать";
    el.innerHTML = `<div class="my-photo"><img src="${photoUrl(mine.id)}" alt="Ваше детское фото">
        <div><p><b>Фото №${mine.n}</b> в игре</p><p class="muted">${stat}</p>
        ${closed ? "" : `<div class="my-actions"><button class="btn secondary" data-pick>Заменить</button>
          <button class="link-btn danger" id="removeBtn">Удалить</button></div>`}</div></div>
      ${closed ? "" : `<p class="muted small">При замене фото все попытки угадать старое сбросятся.</p>`}`;
  } else if (closed) {
    el.innerHTML = `<p class="muted">Вы не загрузили фото в этот раз.</p>`;
  } else {
    el.innerHTML = `<button class="upload" data-pick>
        <span class="upload-icon">📷</span><b>Загрузить детское фото</b>
        <span class="muted">Фото видят все, а кто на нём — знает только приложение</span></button>`;
  }
}

function photoStatus(p) {
  if (p.mine) return `<span class="tag mine">Ваше фото</span>`;
  let html = "";
  if (p.myGuess) {
    html += p.myGuess.correct
      ? `<span class="tag ok">✓ Угадали</span>`
      : `<span class="tag no">✗ Вы сказали: ${esc(p.myGuess.name)}</span>`;
  }
  if (p.owner) html += `<span class="who">Это <b>${esc(p.owner)}</b></span>`;
  else if (!p.myGuess && S.phase === "guessing") html += `<span class="tag go">Угадать →</span>`;
  return html;
}

function renderGrid() {
  const others = S.photos.filter((p) => !p.mine);
  const done = others.filter((p) => p.myGuess);
  const right = done.filter((p) => p.myGuess.correct).length;
  $("#progress").textContent = S.me && others.length
    ? `угадано ${right} из ${others.length}${done.length < others.length && S.phase === "guessing" ? `, осталось ${others.length - done.length}` : ""}`
    : "";
  if (!S.photos.length) {
    $("#grid").innerHTML = `<p class="muted empty">Пока нет ни одного фото. Будьте первым!</p>`;
    return;
  }
  $("#grid").innerHTML = S.photos.map((p) => `
    <button class="kid ${p.mine ? "is-mine" : ""} ${p.myGuess ? (p.myGuess.correct ? "is-ok" : "is-no") : ""}" data-photo="${p.id}">
      <span class="kid-img"><img src="${photoUrl(p.id)}" alt="Детское фото №${p.n}" loading="lazy"><span class="num">№${p.n}</span></span>
      <span class="kid-meta">${photoStatus(p)}</span>
    </button>`).join("");
}

function renderBoard() {
  const el = $("#board");
  if (!S.leaderboard.length) {
    el.innerHTML = `<p class="muted">${S.phase === "upload" ? "Рейтинг появится, когда начнут угадывать." : "Пока никто не угадывал. Станьте первым!"}</p>`;
    return;
  }
  const medal = ["🥇", "🥈", "🥉"];
  el.innerHTML = `<ol class="board">${S.leaderboard.map((r) => `
    <li class="${r.me ? "me" : ""}">
      <span class="place">${medal[r.place - 1] || r.place}</span>
      <span class="name">${esc(r.name)}${r.me ? " (вы)" : ""}</span>
      <span class="score"><b>${r.correct}</b> из ${r.total}</span>
    </li>`).join("")}</ol>
    <p class="muted small">Выше тот, кто угадал больше; при равенстве — кто набрал счёт раньше.</p>`;
}

/* ===== Карточка фото и угадывание ===== */
function openPhoto(id, result) {
  const p = S.photos.find((x) => x.id === id);
  if (!p) return;
  let body = `<p class="s-date">Фото №${p.n}</p>
    <img class="big-kid" src="${photoUrl(p.id)}" alt="Детское фото №${p.n}">`;

  if (result) {
    body += result.correct
      ? `<div class="verdict ok"><b>🎉 Угадали!</b><span>Это действительно ${esc(result.name)}.</span></div>`
      : `<div class="verdict no"><b>🙈 Мимо</b><span>Это не ${esc(result.name)}. Правильный ответ узнаем, когда откроются ответы.</span></div>`;
    const next = nextToGuess(p.id);
    body += next ? `<button class="btn wide" data-photo="${next.id}">Следующее фото →</button>` : `<p class="muted center">Вы попробовали угадать всех! 🎄</p>`;
  } else if (p.mine) {
    body += `<p class="muted center">Это ваше фото. Посмотрим, кто вас узнает!</p>`;
  } else if (p.owner || p.myGuess) {
    body += `<div class="photo-status">${photoStatus(p)}</div>`;
    if (p.owner) body += `<p class="muted center">Узнали ${p.guessed} из ${p.guesses}</p>`;
  } else if (!S.me) {
    body += `<p class="muted center">Чтобы угадывать, сначала представьтесь — это слева или выше на странице.</p>`;
  } else if (S.phase === "upload") {
    body += `<p class="muted center">Угадывать можно с ${fmtTime(S.guessFrom)}. Пока присмотритесь 🙂</p>`;
  } else {
    body += `<h3>Кто это?</h3><p class="muted">Одна попытка — выбирайте внимательно.</p>
      <div class="names">${S.options.map((o) => `<button class="name-btn" data-guess="${p.id}" data-answer="${o.id}">${esc(o.name)}</button>`).join("")}</div>`;
  }
  $("#sheetBody").innerHTML = body;
  const dlg = $("#sheet");
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}

function nextToGuess(afterId) {
  if (S.phase !== "guessing") return null;
  const list = S.photos.filter((p) => !p.mine && !p.myGuess);
  const i = S.photos.findIndex((p) => p.id === afterId);
  return list.find((p) => S.photos.indexOf(p) > i) || list[0] || null;
}

async function doGuess(photoId, answerId, btn) {
  if (busy) return;
  busy = true;
  btn.closest(".names")?.classList.add("busy");
  try {
    const name = S.options.find((o) => o.id === answerId)?.name || "";
    const r = await api({ a: "guess", photoId, answerId });
    await refresh();
    openPhoto(photoId, { correct: r.correct, name });
  } catch (e) {
    toast(e.message);
    btn.closest(".names")?.classList.remove("busy");
    refresh();
  } finally {
    busy = false;
  }
}

/* ===== Загрузка фото ===== */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Не удалось открыть картинку. Попробуйте JPEG или PNG")); };
    img.src = url;
  });
}
// Уменьшаем фото и перекодируем в JPEG: так оно быстрее грузится и теряет метаданные (EXIF)
async function toJpeg(file) {
  const img = await loadImage(file);
  const max = 1200;
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * k);
  c.height = Math.round(img.naturalHeight * k);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}

async function onFile(file) {
  if (!file || busy) return;
  busy = true;
  $("#my").innerHTML = `<p class="muted">Загружаем фото…</p>`;
  try {
    const image = await toJpeg(file);
    await api({ a: "upload", image });
    toast("Фото загружено! Теперь коллеги будут угадывать, кто это 🙂");
  } catch (e) {
    toast(e.message);
  } finally {
    busy = false;
    $("#file").value = "";
    refresh();
  }
}

/* ===== События ===== */
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-photo],[data-guess],[data-pick],#renameBtn,#cancelRename,#removeBtn");
  if (!t) return;
  if (t.dataset.guess) return doGuess(t.dataset.guess, t.dataset.answer, t);
  if (t.dataset.photo) return openPhoto(t.dataset.photo);
  if (t.hasAttribute("data-pick")) return $("#file").click();
  if (t.id === "renameBtn") { editingName = true; renderMe(); $("#nameInput").focus(); return; }
  if (t.id === "cancelRename") { editingName = false; renderMe(); return; }
  if (t.id === "removeBtn") {
    if (!confirm("Удалить ваше фото из игры? Все попытки его угадать тоже пропадут.")) return;
    try { await api({ a: "remove" }); toast("Фото удалено"); } catch (err) { toast(err.message); }
    refresh();
  }
});

document.addEventListener("submit", async (e) => {
  if (e.target.id !== "joinForm") return;
  e.preventDefault();
  if (busy) return;
  busy = true;
  const btn = e.target.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    const r = await api({ a: "join", name: $("#nameInput").value });
    token = r.token;
    store.set(TOKEN_KEY, token);
    editingName = false;
    await refresh();
  } catch (err) {
    toast(err.message);
    btn.disabled = false;
  } finally {
    busy = false;
  }
});

$("#file").addEventListener("change", (e) => onFile(e.target.files[0]));
$("#sheet").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

// Обновляем рейтинг и новые фото, пока страница открыта
setInterval(() => { if (!document.hidden && !busy && !$("#sheet").open && !editingName) refresh(); }, 20000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });

/* ===== Снегопад ===== */
(function startSnow() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const c = $("#snow");
  const ctx = c.getContext("2d");
  let flakes = [];
  function resize() {
    c.width = innerWidth; c.height = innerHeight;
    flakes = Array.from({ length: Math.min(80, innerWidth / 12) }, () => ({
      x: Math.random() * c.width, y: Math.random() * c.height,
      r: Math.random() * 2 + 0.5, v: Math.random() * 0.6 + 0.2, p: Math.random() * 6.28,
    }));
  }
  function draw() {
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = "rgba(255,255,255,.6)";
    for (const f of flakes) {
      f.y += f.v; f.p += 0.01; f.x += Math.sin(f.p) * 0.3;
      if (f.y > c.height) { f.y = -5; f.x = Math.random() * c.width; }
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
    }
    requestAnimationFrame(draw);
  }
  addEventListener("resize", resize);
  resize();
  draw();
})();

refresh();
