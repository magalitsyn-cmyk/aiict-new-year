// Обратный отсчёт до Нового года
const target = new Date(new Date().getFullYear() + 1, 0, 1);
const pad = n => String(n).padStart(2, "0");
function tick() {
  const diff = Math.max(0, target - new Date());
  const s = Math.floor(diff / 1000);
  document.getElementById("d").textContent = Math.floor(s / 86400);
  document.getElementById("h").textContent = pad(Math.floor(s / 3600) % 24);
  document.getElementById("m").textContent = pad(Math.floor(s / 60) % 60);
  document.getElementById("s").textContent = pad(s % 60);
}
tick(); setInterval(tick, 1000);

// Снегопад
const c = document.getElementById("snow"), ctx = c.getContext("2d");
let flakes = [];
function resize() {
  c.width = innerWidth; c.height = innerHeight;
  flakes = Array.from({ length: Math.min(200, innerWidth / 6) }, () => ({
    x: Math.random() * c.width, y: Math.random() * c.height,
    r: Math.random() * 2.5 + 0.5, v: Math.random() * 0.8 + 0.3, d: Math.random() * 2 * Math.PI
  }));
}
function draw() {
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = "rgba(255,255,255,.8)";
  for (const f of flakes) {
    f.y += f.v; f.d += 0.01; f.x += Math.sin(f.d) * 0.4;
    if (f.y > c.height) { f.y = -5; f.x = Math.random() * c.width; }
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 2 * Math.PI); ctx.fill();
  }
  requestAnimationFrame(draw);
}
addEventListener("resize", resize); resize();
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) draw();
