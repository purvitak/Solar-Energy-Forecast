"use strict";

const REGIME_LABEL = { clear: "Clear sky expected", partly_cloudy: "Partly cloudy expected", overcast: "Overcast expected" };
const tooltip = document.getElementById("tooltip");
const state = { days: [], index: new Map(), current: null, yMax: 1000, hover: null };

const fmt = (value, places = 0) =>
  value == null || !Number.isFinite(value) ? "—"
    : value.toLocaleString("en-IN", { minimumFractionDigits: places, maximumFractionDigits: places });
const clock = (minutes) => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const period = (slot) => `${clock(slot * 10)}–${slot === 143 ? "24:00" : clock(slot * 10 + 10)}`;
const longDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB",
  { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB",
  { day: "numeric", month: "short", year: "numeric" });
const el = (tag, attrs = {}, html = "") => {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  node.innerHTML = html;
  return node;
};
const svg = (tag, attrs = {}) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  return node;
};

function showTooltip(html, x, y) {
  tooltip.innerHTML = html;
  tooltip.hidden = false;
  const { width, height } = tooltip.getBoundingClientRect();
  const left = Math.min(Math.max(8, x + 14), window.innerWidth - width - 8);
  const top = y - height - 14 < 8 ? y + 16 : y - height - 14;
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}
const hideTooltip = () => { tooltip.hidden = true; };

/* ---------- Results ---------- */

function renderResults(results) {
  const final = results.comparison.find((row) => row.final);
  const stats = [
    [`${fmt(results.improvement_pct.persistence, 1)}`, "%", "lower error than repeating yesterday's sunlight (persistence)"],
    [`${fmt(results.improvement_pct.paper, 1)}`, "%", "lower error than the published model this work builds on"],
    [fmt(final.rmse, 1), "W/m²", "average hourly error in daylight (RMSE)"],
    [fmt(results.test_days), "days", "in the held-out test year, scored once after the model was frozen"],
  ];
  document.getElementById("headline-stats").replaceChildren(...stats.map(([value, unit, label]) =>
    el("div", { class: "stat" }, `<div class="stat-value">${value}<span class="stat-unit">${unit}</span></div><div class="stat-label">${label}</div>`)));

  document.getElementById("results-intro").textContent =
    `Average forecast error per daylight hour over ${fmt(results.test_days)} test days ` +
    `(${shortDate(results.test_period[0])} to ${shortDate(results.test_period[1])}, ` +
    `${fmt(results.daylight_hours)} daylight hours). Lower is better.`;

  const max = Math.max(...results.comparison.map((row) => row.rmse));
  const chart = document.getElementById("comparison-chart");
  chart.replaceChildren(...results.comparison.map((row) => {
    const node = el("div", { class: `bar-row${row.final ? " is-final" : ""}` },
      `<span class="bar-label">${row.label}</span>
       <span class="bar-track"><span class="bar" style="width:${(row.rmse / max) * 82}%"></span><span class="bar-value">${fmt(row.rmse, 1)}</span></span>`);
    const tip = `<strong>${row.label}</strong><br>RMSE ${fmt(row.rmse, 2)} W/m² · MAE ${fmt(row.mae, 2)} W/m²<br><span class="tt-sub">nRMSE ${fmt(row.nrmse, 1)}%</span>`;
    node.addEventListener("pointermove", (e) => showTooltip(tip, e.clientX, e.clientY));
    node.addEventListener("pointerleave", hideTooltip);
    return node;
  }));

  document.getElementById("comparison-table").innerHTML =
    `<thead><tr><th>Method</th><th>RMSE (W/m²)</th><th>MAE (W/m²)</th><th>nRMSE (%)</th></tr></thead><tbody>` +
    results.comparison.map((row) =>
      `<tr><td>${row.label}</td><td>${fmt(row.rmse, 2)}</td><td>${fmt(row.mae, 2)}</td><td>${fmt(row.nrmse, 2)}</td></tr>`).join("") +
    "</tbody>";

  const days = results.regime_days;
  const notes = [
    ["RMSE", "Root-mean-square error: the typical size of a forecast miss, with large misses weighted more heavily. A clear midday sun in Mumbai is around 900–1,000 W/m²."],
    ["Final model vs. the network alone", "Statistically tied on the test year (paired bootstrap, 95% confidence). The blend was chosen on development data before the test year was scored."],
    ["Monsoon vs. the rest of the year", `${fmt(results.seasonal_rmse.monsoon, 1)} W/m² in the monsoon, ${fmt(results.seasonal_rmse.rest_of_year, 1)} W/m² outside it.`],
    ["At full 10-minute detail", `${fmt(results.ten_minute_rmse, 1)} W/m² RMSE across all daylight 10-minute periods.`],
    ["Sky conditions in the test year", `${days.clear} clear, ${days.partly_cloudy} partly cloudy and ${days.overcast} overcast days, by forecast cloud cover.`],
  ];
  document.getElementById("results-notes").innerHTML =
    notes.map(([term, text]) => `<dt>${term}</dt><dd>${text}</dd>`).join("");
}

/* ---------- Explorer ---------- */

function pvSettings() {
  const capacity = parseFloat(document.getElementById("pv-capacity").value);
  const ratio = parseFloat(document.getElementById("pv-ratio").value);
  return capacity > 0 && Number.isFinite(capacity) && ratio > 0 && ratio <= 1 ? { capacity, ratio } : null;
}
const pvAt = (ghi, pv) => (pv ? pv.capacity * (ghi / 1000) * pv.ratio : null);

function dayStats(day) {
  let peak = 0;
  day.ghi.forEach((v, i) => { if (v > day.ghi[peak]) peak = i; });
  const total = day.ghi.reduce((a, b) => a + b, 0) / 6 / 1000; // kWh/m² from 10-minute means
  const lit = day.daylight ? day.ghi.slice(day.daylight[0], day.daylight[1] + 1) : [];
  return { peak, peakValue: day.ghi[peak], total, daytimeMean: lit.length ? lit.reduce((a, b) => a + b, 0) / lit.length : null };
}

function renderPv() {
  const out = document.getElementById("pv-out");
  const pv = pvSettings();
  if (!pv || !state.current) {
    out.innerHTML = `<span class="empty">Enter a system size to see estimated output.</span>`;
    return;
  }
  const stats = dayStats(state.current);
  out.innerHTML =
    `<div class="kpi"><div class="kpi-label">Peak power</div><div class="kpi-value">${fmt(pvAt(stats.peakValue, pv), 2)}<span class="kpi-unit">kW</span></div></div>
     <div class="kpi"><div class="kpi-label">Energy this day</div><div class="kpi-value">${fmt(stats.total * pv.capacity * pv.ratio, 1)}<span class="kpi-unit">kWh</span></div></div>`;
}

function renderDay(date, { updateUrl = true } = {}) {
  const i = state.index.get(date);
  if (i == null) return;
  const day = state.days[i];
  state.current = day;
  const input = document.getElementById("date-input");
  input.value = date;
  document.getElementById("prev-day").disabled = i === 0;
  document.getElementById("next-day").disabled = i === state.days.length - 1;
  document.getElementById("day-label").textContent = longDate(date);
  const pill = document.getElementById("regime-pill");
  pill.dataset.regime = day.regime;
  pill.textContent = REGIME_LABEL[day.regime];

  const s = dayStats(day);
  const kpis = [
    ["Peak irradiance", fmt(s.peakValue), "W/m²"],
    ["Peak time", period(s.peak).split("–")[0], "IST"],
    ["Daily solar energy", fmt(s.total, 2), "kWh/m²"],
    ["Daytime average", fmt(s.daytimeMean), "W/m²"],
  ];
  document.getElementById("day-kpis").innerHTML = kpis.map(([label, value, unit]) =>
    `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${value}<span class="kpi-unit">${unit}</span></div></div>`).join("");

  drawChart();
  renderPv();
  if (updateUrl) history.replaceState(null, "", `?date=${date}#explorer`);
}

function niceMax(value) {
  const step = 200;
  return Math.max(step, Math.ceil(value / step) * step);
}

function drawChart() {
  const host = document.getElementById("day-chart");
  const day = state.current;
  if (!day) return;
  const W = host.clientWidth, H = host.clientHeight;
  const m = { top: 16, right: 12, bottom: 28, left: 44 };
  const w = W - m.left - m.right, h = H - m.top - m.bottom;
  const x = (minute) => m.left + (minute / 1440) * w;
  const y = (v) => m.top + h - (v / state.yMax) * h;
  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" });

  const grid = svg("g", { class: "grid" }), axis = svg("g", { class: "axis" });
  for (let v = 0; v <= state.yMax; v += 200) {
    grid.append(svg("line", { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v) }));
    const t = svg("text", { x: m.left - 8, y: y(v) + 4, "text-anchor": "end" });
    t.textContent = v.toLocaleString("en-IN");
    axis.append(t);
  }
  const hourStep = w < 420 ? 6 : 3;
  for (let hr = 0; hr <= 24; hr += hourStep) {
    const t = svg("text", { x: x(hr * 60), y: H - 8, "text-anchor": hr === 0 ? "start" : hr === 24 ? "end" : "middle" });
    t.textContent = hr === 24 ? "24:00" : clock(hr * 60);
    axis.append(t);
  }
  root.append(grid, axis);

  const pts = day.ghi.map((v, i) => [x(i * 10 + 5), y(v)]);
  const line = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join("");
  root.append(svg("path", { class: "area", d: `${line}L${pts[143][0]},${y(0)}L${pts[0][0]},${y(0)}Z` }));
  root.append(svg("path", { class: "line", d: line }));

  const s = dayStats(day);
  if (s.peakValue > 0) {
    const [px, py] = pts[s.peak];
    root.append(svg("circle", { class: "peak", cx: px, cy: py, r: 5 }));
    const label = svg("text", { class: "peak-label", x: px, y: Math.max(12, py - 12), "text-anchor": "middle" });
    label.textContent = `Peak ${fmt(s.peakValue)} W/m²`;
    root.append(label);
  }

  const cross = svg("line", { class: "cross", y1: m.top, y2: m.top + h, visibility: "hidden" });
  const dot = svg("circle", { class: "dot", r: 5, visibility: "hidden" });
  root.append(cross, dot);
  host.replaceChildren(root);
  host.setAttribute("aria-label",
    `Forecast irradiance for ${longDate(day.date)}: peak ${fmt(s.peakValue)} W/m² at ${clock(s.peak * 10)} IST, daily total ${fmt(s.total, 2)} kWh per square metre.`);

  const show = (slot, clientX, clientY) => {
    state.hover = slot;
    const [px, py] = pts[slot];
    cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
    dot.setAttribute("cx", px); dot.setAttribute("cy", py); dot.setAttribute("visibility", "visible");
    const pv = pvSettings();
    const pvLine = pv ? `<br>Estimated PV <strong>${fmt(pvAt(day.ghi[slot], pv), 2)} kW</strong>` : "";
    showTooltip(`<span class="tt-sub">${period(slot)} IST</span><br>GHI <strong>${fmt(day.ghi[slot])} W/m²</strong>${pvLine}`, clientX, clientY);
  };
  const hide = () => {
    state.hover = null;
    cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); hideTooltip();
  };
  host.onpointermove = (e) => {
    const rect = host.getBoundingClientRect();
    const minute = ((e.clientX - rect.left - m.left) / w) * 1440;
    if (minute < 0 || minute > 1440) return hide();
    const slot = Math.min(143, Math.max(0, Math.floor(minute / 10)));
    show(slot, e.clientX, rect.top + pts[slot][1]);
  };
  host.onpointerleave = hide;
  host.tabIndex = 0;
  host.onkeydown = (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const next = Math.min(143, Math.max(0, (state.hover ?? s.peak) + (e.key === "ArrowRight" ? 1 : -1)));
    const rect = host.getBoundingClientRect();
    show(next, rect.left + pts[next][0], rect.top + pts[next][1]);
  };
  host.onblur = hide;
}

function downloadCsv() {
  const day = state.current;
  if (!day) return;
  const pv = pvSettings();
  const rows = [["period_start_ist", "period_end_ist", "ghi_forecast_wm2", ...(pv ? ["pv_estimate_kw"] : [])]];
  day.ghi.forEach((v, i) => {
    const [start, end] = period(i).split("–");
    rows.push([`${day.date} ${start}`, end, v, ...(pv ? [pvAt(v, pv).toFixed(3)] : [])]);
  });
  const blob = new Blob(["﻿" + rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" });
  const link = el("a", { href: URL.createObjectURL(blob), download: `mumbai-solar-forecast-${day.date}.csv` });
  link.click();
  URL.revokeObjectURL(link.href);
}

function step(delta) {
  const i = state.index.get(state.current.date) + delta;
  if (i >= 0 && i < state.days.length) renderDay(state.days[i].date);
}

function initExplorer(forecasts) {
  state.days = forecasts.days;
  state.days.forEach((d, i) => state.index.set(d.date, i));
  state.yMax = niceMax(Math.max(...state.days.map((d) => Math.max(...d.ghi))));
  const input = document.getElementById("date-input");
  input.min = state.days[0].date;
  input.max = state.days.at(-1).date;
  input.addEventListener("change", () => {
    if (state.index.has(input.value)) renderDay(input.value);
    else input.value = state.current.date;
  });
  document.getElementById("prev-day").addEventListener("click", () => step(-1));
  document.getElementById("next-day").addEventListener("click", () => step(1));
  document.getElementById("download").addEventListener("click", downloadCsv);
  ["pv-capacity", "pv-ratio"].forEach((id) => document.getElementById(id).addEventListener("input", renderPv));
  let resize;
  window.addEventListener("resize", () => { clearTimeout(resize); resize = setTimeout(drawChart, 120); });

  const requested = new URLSearchParams(location.search).get("date");
  renderDay(state.index.has(requested) ? requested : state.days.at(-1).date, { updateUrl: false });
}

async function load(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

Promise.all([load("data/results.json"), load("data/forecasts.json")])
  .then(([results, forecasts]) => { renderResults(results); initExplorer(forecasts); })
  .catch((error) => {
    console.error(error);
    document.getElementById("explorer").querySelector(".card").replaceChildren(
      el("p", { class: "error" }, "The forecast data couldn't be loaded. Please refresh the page."));
  });
