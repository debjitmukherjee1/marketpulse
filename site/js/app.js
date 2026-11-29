/* MarketPulse — 100% static. Reads pre-computed JSON; Monte Carlo runs in-browser.
   No API keys, no live server, no per-visitor cost. */

const state = {
  manifest: null, summary: null,
  cache: {},          // code -> full index json (series)
  selected: null,     // code for price chart
  range: 9999,        // days shown
  compare: false,
};
let priceChart, simChart;
const escHtml = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// distinct-enough palette for the 15-way "compare all" overlay
const PALETTE = ["#f3f3f1","#ff6a4a","#3ddc97","#8f7dff","#1fd8c4","#ffb35c",
  "#6aa9ff","#ff7ab8","#c7e86b","#b48cff","#5ce0e6","#ff9a6a","#9fa3ab","#e8d27a","#7fd1a8"];

// ---- boot -----------------------------------------------------------------
async function boot() {
  try {
    const [manifest, summary] = await Promise.all([
      fetch("data/manifest.json").then(r => r.json()),
      fetch("data/summary.json").then(r => r.json()),
    ]);
    state.manifest = manifest;
    state.summary = summary;
    state.selected = summary.cards[0].code;
    document.getElementById("updated-at").textContent = summary.updated_at || "—";
    renderCards();
    buildSimIndexSelect();
    await loadPriceChart();
    positionIndicatorToActive();
  } catch (e) {
    console.error(e);
    document.getElementById("index-grid").innerHTML =
      "<p class='muted'>Could not load data. If running locally, serve with <code>python -m http.server</code>.</p>";
  }
}

// ---- helpers --------------------------------------------------------------
const fmtNum = n => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const pct = n => (n >= 0 ? "+" : "") + Number(n).toFixed(2) + "%";
const cls = n => n > 0.001 ? "pos" : n < -0.001 ? "neg" : "flat";

async function getIndex(code) {
  if (state.cache[code]) return state.cache[code];
  const res = await fetch(`data/indices/${code}.json`);
  if (!res.ok) throw new Error(`Failed to load ${code} (HTTP ${res.status})`);
  const data = await res.json();
  state.cache[code] = data;
  return data;
}

// ---- index cards ----------------------------------------------------------
function renderCards() {
  const grid = document.getElementById("index-grid");
  grid.innerHTML = "";
  state.summary.cards.forEach((c, i) => {
    const el = document.createElement("div");
    el.className = "index-card" + (c.code === state.selected ? " selected" : "");
    el.style.setProperty("--i", i);
    el.dataset.code = c.code;
    el.innerHTML = `
      <div class="index-name">${escHtml(c.name)} <span class="index-country">· ${escHtml(c.country)}</span>${
        c.source === "stale" ? ' <span class="small muted">· stale</span>' : ""
      }</div>
      <div class="index-level">${fmtNum(c.level)}</div>
      <div class="index-changes">
        <span class="${cls(c.change_today)}">${pct(c.change_today)}</span> today
        <span class="sep">·</span>
        <span class="${cls(c.ytd)}">${pct(c.ytd)}</span> YTD
      </div>`;
    el.addEventListener("click", () => selectIndex(c.code));
    grid.appendChild(el);
  });
}

async function selectIndex(code) {
  state.selected = code;
  document.querySelectorAll(".index-card").forEach(el =>
    el.classList.toggle("selected", el.dataset.code === code));
  if (!state.compare) await loadPriceChart();
}

// ---- price history chart --------------------------------------------------
function sliceByRange(series, days) {
  return days >= 9999 ? series : series.slice(-days);
}

async function loadPriceChart() {
  if (state.compare) return loadCompareChart();
  try {
    const idx = await getIndex(state.selected);
    const s = sliceByRange(idx.series, state.range);
    document.getElementById("chart-title").textContent = `${idx.name} — Price History`;
    drawPrice({
      labels: s.map(p => p.d),
      datasets: [{
        label: idx.name,
        data: s.map(p => p.c),
        borderColor: "#f3f3f1",
        backgroundColor: "rgba(243,243,241,.12)",
        borderWidth: 2, fill: true, pointRadius: 0, tension: .12,
      }]
    }, false);
  } catch (e) {
    console.error(e);
    document.getElementById("chart-title").textContent = "Could not load price history";
  }
}

async function loadCompareChart() {
  document.getElementById("chart-title").textContent = "All Indices — rebased to 100";
  try {
    const all = await Promise.all(state.manifest.indices.map(m => getIndex(m.code)));
    const sliced = all.map(idx => sliceByRange(idx.series, state.range));

    // Different markets close on different calendar days (national holidays),
    // so trading-day counts differ across indices. Align every dataset to the
    // union of dates seen across all of them, rather than plotting each
    // dataset positionally against a single "longest" label set — otherwise
    // shorter series silently shift onto the wrong dates.
    const dateSet = new Set();
    sliced.forEach(s => s.forEach(p => dateSet.add(p.d)));
    const labels = Array.from(dateSet).sort();

    const datasets = sliced.map((s, i) => {
      const base = s[0] ? s[0].c : 1;
      const byDate = new Map(s.map(p => [p.d, p.c]));
      return {
        label: all[i].name,
        data: labels.map(d => byDate.has(d) ? +(byDate.get(d) / base * 100).toFixed(2) : null),
        spanGaps: true,
        borderColor: PALETTE[i % PALETTE.length],
        borderWidth: 1.4, fill: false, pointRadius: 0, tension: .12,
      };
    });
    drawPrice({ labels, datasets }, true);
  } catch (e) {
    console.error(e);
    document.getElementById("chart-title").textContent = "Could not load comparison data";
  }
}

function drawPrice(data, showLegend) {
  const ctx = document.getElementById("price-chart");
  const opts = {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: showLegend, position: "top",
        labels: { color: "#a8aab0", font: { family: "Geist Mono", size: 11 }, boxWidth: 18, usePointStyle: false } },
      tooltip: { enabled: true }
    },
    scales: {
      x: { ticks: { color: "#8f9199", maxTicksLimit: 8, font: { family: "Geist Mono" } }, grid: { color: "rgba(255,255,255,.06)" } },
      y: { ticks: { color: "#8f9199", font: { family: "Geist Mono" } }, grid: { color: "rgba(255,255,255,.08)" } }
    },
    animation: { duration: 500, easing: "easeOutQuart" }
  };
  if (priceChart) { priceChart.data = data; priceChart.options = opts; priceChart.update(); return; }
  priceChart = new Chart(ctx, { type: "line", data, options: opts });
}

// ---- Monte Carlo (in-browser) --------------------------------------------
function gaussian() {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function quantile(sortedArr, q) {
  const pos = (sortedArr.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  if (lo === hi) return sortedArr[lo];
  return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (pos - lo);
}

function simulate(spot, mu, sigma, years, paths) {
  const steps = Math.max(2, Math.round(years * 252));
  const dt = 1 / 252;
  // mu is already the annualized MEAN of daily log-returns (see run_all.py
  // _calibrate), which by the GBM identity already equals (true_drift - 1/2 sigma^2).
  // Do not subtract 1/2 sigma^2 again here, or drift is biased low by that amount.
  const drift = mu * dt;
  const vol = sigma * Math.sqrt(dt);

  const matrix = new Array(paths);
  const finals = new Float64Array(paths);
  for (let p = 0; p < paths; p++) {
    const row = new Float64Array(steps + 1);
    row[0] = spot;
    let s = spot;
    for (let t = 1; t <= steps; t++) { s *= Math.exp(drift + vol * gaussian()); row[t] = s; }
    matrix[p] = row;
    finals[p] = s;
  }
  const p5 = new Float64Array(steps + 1), p50 = new Float64Array(steps + 1), p95 = new Float64Array(steps + 1);
  const col = new Float64Array(paths);
  for (let t = 0; t <= steps; t++) {
    for (let p = 0; p < paths; p++) col[p] = matrix[p][t];
    col.sort();
    p5[t] = quantile(col, 0.05); p50[t] = quantile(col, 0.50); p95[t] = quantile(col, 0.95);
  }
  let losses = 0;
  for (let p = 0; p < paths; p++) if (finals[p] < spot) losses++;
  // a dozen faint sample paths for texture
  const samples = [];
  for (let k = 0; k < 12; k++) samples.push(matrix[Math.floor(Math.random() * paths)]);
  return { steps, p5, p50, p95, samples, spot,
    pLoss: losses / paths,
    medianEnd: p50[steps], var5: p5[steps], p95End: p95[steps] };
}

async function runSimulation() {
  const code = document.getElementById("sim-index").value;
  const years = parseFloat(document.getElementById("sim-horizon").value);
  const paths = parseInt(document.getElementById("sim-paths").value, 10);
  const btn = document.getElementById("run-sim");
  btn.textContent = "Running…"; btn.disabled = true;
  try {
    const idx = await getIndex(code);
    const { mu, sigma } = idx.calibration;
    const spot = idx.level;
    // let the button repaint before the heavy loop
    await new Promise(r => setTimeout(r, 20));
    const res = simulate(spot, mu, sigma, years, paths);
    drawSim(res, idx);
    renderSimStats(res, idx, mu, sigma);
  } catch (e) {
    console.error(e);
    document.getElementById("sim-stats").innerHTML =
      "<p class='muted'>Could not run simulation — failed to load index data.</p>";
  } finally {
    btn.textContent = "Run simulation"; btn.disabled = false;
  }
}

function drawSim(res, idx) {
  const labels = Array.from({ length: res.steps + 1 }, (_, i) => i);
  const faint = "rgba(255,255,255,.07)";
  const sampleSets = res.samples.map(row => ({
    data: Array.from(row), borderColor: faint, borderWidth: .7,
    pointRadius: 0, fill: false, tension: 0, order: 5 }));
  const datasets = [
    { label: "95th percentile", data: Array.from(res.p95), borderColor: "#3ddc97",
      borderWidth: 1.8, borderDash: [6, 4], pointRadius: 0, fill: false, tension: .1, order: 1 },
    { label: "Median", data: Array.from(res.p50), borderColor: "#f3f3f1",
      borderWidth: 2.4, pointRadius: 0, fill: false, tension: .1, order: 0 },
    { label: "5th percentile", data: Array.from(res.p5), borderColor: "#ff6a4a",
      borderWidth: 1.8, borderDash: [6, 4], pointRadius: 0, fill: false, tension: .1, order: 1 },
    ...sampleSets,
  ];
  const opts = {
    responsive: true, maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { filter: item => item.datasetIndex < 3 }
    },
    scales: {
      x: { title: { display: true, text: "Trading days ahead", color: "#8f9199", font: { family: "Geist Mono" } },
           ticks: { color: "#8f9199", maxTicksLimit: 10, font: { family: "Geist Mono" } }, grid: { color: "rgba(255,255,255,.06)" } },
      y: { ticks: { color: "#8f9199", font: { family: "Geist Mono" } }, grid: { color: "rgba(255,255,255,.08)" } }
    },
    animation: { duration: 400, easing: "easeOutQuart" }
  };
  const ctx = document.getElementById("sim-chart");
  if (simChart) { simChart.data = { labels, datasets }; simChart.options = opts; simChart.update(); return; }
  simChart = new Chart(ctx, { type: "line", data: { labels, datasets }, options: opts });
}

function renderSimStats(res, idx, mu, sigma) {
  const chg = v => `${v >= 0 ? "+" : ""}${((v / res.spot - 1) * 100).toFixed(2)}%`;
  const stats = [
    ["Index", idx.name, ""],
    ["Spot", fmtNum(res.spot), ""],
    ["Median outcome", fmtNum(res.medianEnd), chg(res.medianEnd)],
    ["5% VaR level", fmtNum(res.var5), chg(res.var5)],
    ["95th percentile", fmtNum(res.p95End), chg(res.p95End)],
    ["P(loss)", (res.pLoss * 100).toFixed(0) + "%", ""],
    ["Calibration", `μ ${(mu * 100).toFixed(1)}% · σ ${(sigma * 100).toFixed(1)}%`, ""],
  ];
  const row = document.getElementById("sim-stats");
  row.innerHTML = stats.map(([label, val, sub]) => {
    const subCls = sub.startsWith("+") ? "pos" : sub.startsWith("-") ? "neg" : "";
    return `<div class="stat">
      <div class="stat-label">${label}</div>
      <div class="stat-value">${val}${sub ? ` <span class="small ${subCls}">${sub}</span>` : ""}</div>
    </div>`;
  }).join("");
}

function buildSimIndexSelect() {
  const sel = document.getElementById("sim-index");
  sel.innerHTML = "";
  state.summary.cards.forEach(c => {
    const o = document.createElement("option");
    o.value = c.code; o.textContent = `${c.name} · ${c.country}`;
    sel.appendChild(o);
  });
}

// ---- interactions ---------------------------------------------------------
document.getElementById("range-toggle").addEventListener("click", e => {
  const btn = e.target.closest("button"); if (!btn) return;
  document.querySelectorAll("#range-toggle button").forEach(b => b.classList.remove("active"));
  btn.classList.add("active");
  state.range = parseInt(btn.dataset.range, 10);
  loadPriceChart();
});
document.getElementById("compare-all").addEventListener("change", e => {
  state.compare = e.target.checked;
  loadPriceChart();
});
document.getElementById("run-sim").addEventListener("click", runSimulation);

// tabs + sliding indicator
const indicator = document.getElementById("tab-indicator");
function moveIndicator(tab) {
  indicator.style.left = tab.offsetLeft + "px";
  indicator.style.width = tab.offsetWidth + "px";
}
function positionIndicatorToActive() {
  const a = document.querySelector(".tab.active"); if (a) moveIndicator(a);
}
document.querySelectorAll(".tab").forEach(t => {
  t.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(x => {
      x.classList.remove("active");
      x.setAttribute("aria-selected", "false");
    });
    document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
    t.classList.add("active");
    t.setAttribute("aria-selected", "true");
    document.getElementById(t.dataset.tab).classList.add("active");
    moveIndicator(t);
    // charts need a resize nudge when their panel becomes visible
    if (t.dataset.tab === "overview" && priceChart) priceChart.resize();
    if (t.dataset.tab === "simulator" && simChart) simChart.resize();
  });
});
window.addEventListener("resize", positionIndicatorToActive);

boot();
