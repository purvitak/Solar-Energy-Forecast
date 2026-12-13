"use strict";
// Static port of dashboard/app.py, dashboard/calculations.py and dashboard/charts.py.

const BLUE = "#3877e8", TEAL = "#12a58a", AMBER = "#edac32";
const $ = (id) => document.getElementById(id);
const tooltip = $("tooltip");

const state = {
  days: [], byDate: new Map(), day: null,
  view: "Day", hour: 12, interval: 72, inspector: 72, metric: "GHI",
};

/* ---------- Formatting ---------- */

const value = (n, places = 1) => (n == null || !Number.isFinite(n) ? "—"
  : n.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places }));
const pad = (n) => String(n).padStart(2, "0");
const clock = (minutes) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
const slotStart = (slot) => clock(slot * 10);
const slotEnd = (slot) => clock(slot * 10 + 10);
const slotPeriod = (slot) => `${slotStart(slot)}–${slotEnd(slot)}`;
const parseDate = (iso) => new Date(`${iso}T00:00:00`);
const fmtDate = (iso, opts) => parseDate(iso).toLocaleDateString("en-GB", opts);
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------- Calculations (mirror dashboard/calculations.py) ---------- */

function pvParameters() {
  const capRaw = $("pv-capacity").value.trim(), ratioRaw = $("pv-ratio").value.trim();
  const capacity = parseFloat(capRaw), ratio = parseFloat(ratioRaw);
  const capOk = capRaw !== "" && Number.isFinite(capacity) && capacity > 0;
  const ratioOk = ratioRaw !== "" && Number.isFinite(ratio) && ratio > 0 && ratio <= 1;
  $("pv-capacity").setAttribute("aria-invalid", capRaw !== "" && !capOk);
  $("pv-ratio").setAttribute("aria-invalid", ratioRaw !== "" && !ratioOk);
  const problems = [];
  if (capRaw !== "" && !capOk) problems.push("DC capacity must be a positive value in kWp.");
  if (ratioRaw !== "" && !ratioOk) problems.push("Performance ratio must be greater than zero and at most one.");
  $("pv-message").textContent = problems.length ? problems.join(" ") : "Enter both values. GHI is used as a plane-of-array proxy.";
  return capOk && ratioOk ? { capacity, ratio } : null;
}

function buildFrame(day, pv) {
  return day.ghi.map((ghi, slot) => ({
    slot, hour: Math.floor(slot / 6), ghi,
    pv: pv ? pv.capacity * (ghi / 1000) * pv.ratio : null,
    daylight: day.daylight != null && slot >= day.daylight[0] && slot <= day.daylight[1],
  }));
}

const energyKwh = (rows) => (rows.length && rows.every((r) => r.pv != null) ? rows.reduce((a, r) => a + r.pv, 0) / 6 : null);

function summary(rows) {
  if (!rows.length) return { peakGhi: null, peakPv: null, energy: null, peakTime: null, daytimeMean: null };
  let peak = rows[0];
  rows.forEach((r) => { if (r.ghi > peak.ghi) peak = r; });
  const lit = rows.filter((r) => r.daylight);
  return {
    peakGhi: peak.ghi,
    peakPv: rows.every((r) => r.pv != null) ? Math.max(...rows.map((r) => r.pv)) : null,
    energy: energyKwh(rows),
    peakTime: slotStart(peak.slot),
    daytimeMean: lit.length ? lit.reduce((a, r) => a + r.ghi, 0) / lit.length : null,
  };
}

function hourlySummary(frame) {
  return Array.from({ length: 24 }, (_, hour) => {
    const rows = frame.filter((r) => r.hour === hour);
    return {
      hour,
      ghi: rows.reduce((a, r) => a + r.ghi, 0) / rows.length,
      pv: rows.every((r) => r.pv != null) ? rows.reduce((a, r) => a + r.pv, 0) / rows.length : null,
      energy: energyKwh(rows),
    };
  });
}

function selectView(frame) {
  if (state.view === "10-minute") return frame.filter((r) => r.slot === state.interval);
  if (state.view === "Hour") return frame.filter((r) => r.hour === state.hour);
  return frame;
}

/* ---------- Tooltip ---------- */

function showTip(html, x, y) {
  tooltip.innerHTML = html;
  tooltip.hidden = false;
  const { width, height } = tooltip.getBoundingClientRect();
  tooltip.style.left = `${Math.min(Math.max(8, x - width / 2), innerWidth - width - 8)}px`;
  tooltip.style.top = `${y - height - 12 < 8 ? y + 14 : y - height - 12}px`;
}
const hideTip = () => { tooltip.hidden = true; };

/* ---------- Charts (mirror dashboard/charts.py) ---------- */

const NS = "http://www.w3.org/2000/svg";
function node(tag, attrs = {}, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}

function niceTicks(max) {
  if (!(max > 0)) return { top: 1, step: 0.2 };
  const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  return { top: Math.ceil(max / step) * step, step };
}
const tickLabel = (v, step) => (step < 1 ? v.toFixed(step < 0.1 ? 2 : 1) : Math.round(v).toLocaleString("en-US"));

function frameChart(host, { left = 52, bottom = 26, top = 10, right = 14, yMax, unit, mini = false, xTitle }) {
  const W = host.clientWidth, H = host.clientHeight;
  const m = mini ? { left: 6, right: 6, top: 4, bottom: 20 } : { left, right, top, bottom: xTitle ? bottom + 16 : bottom };
  const svg = node("svg", { viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" });
  const plot = { x: m.left, y: m.top, w: W - m.left - m.right, h: H - m.top - m.bottom };
  const { top: yTop, step } = niceTicks(yMax);
  const y = (v) => plot.y + plot.h - (v / yTop) * plot.h;
  if (!mini) {
    const grid = node("g", { class: "grid" }), axis = node("g", { class: "axis" });
    for (let v = 0; v <= yTop + step / 2; v += step) {
      grid.append(node("line", { x1: plot.x, x2: plot.x + plot.w, y1: y(v), y2: y(v) }));
      axis.append(node("text", { x: plot.x - 8, y: y(v) + 3.5, "text-anchor": "end" }, tickLabel(v, step)));
    }
    const t = node("text", { class: "title", transform: `translate(12 ${plot.y + plot.h / 2}) rotate(-90)`, "text-anchor": "middle" }, unit);
    axis.append(t);
    if (xTitle) axis.append(node("text", { class: "title", x: plot.x + plot.w / 2, y: H - 4, "text-anchor": "middle" }, xTitle));
    svg.append(grid, axis);
  }
  return { svg, plot, y, H };
}

function profile(host, rows, field, { interval = null, selectedHour = null, mini = false } = {}) {
  const power = field === "pv";
  const color = power ? TEAL : BLUE, unit = power ? "kW" : "W/m²";
  const full = rows.length >= 100;
  const x0 = full ? 0 : rows[0].slot * 10, x1 = full ? 1440 : rows.at(-1).slot * 10 + 10;
  const values = rows.map((r) => r[field]);
  const { svg, plot, y, H } = frameChart(host, { yMax: Math.max(...values), unit, mini });
  const x = (minute) => plot.x + ((minute - x0) / (x1 - x0)) * plot.w;

  const axis = node("g", { class: "axis" });
  const ticks = full ? Array.from({ length: 9 }, (_, i) => i * 180) : Array.from({ length: 7 }, (_, i) => x0 + i * 10);
  const every = full && plot.w < 380 ? 2 : 1;
  ticks.forEach((t, i) => {
    if (i % every) return;
    axis.append(node("text", { x: x(t), y: H - (mini ? 4 : 8), "text-anchor": "middle" }, clock(t)));
  });
  svg.append(axis);

  if (selectedHour != null) {
    svg.append(node("rect", { x: x(selectedHour * 60), y: plot.y, width: x(selectedHour * 60 + 60) - x(selectedHour * 60), height: plot.h, fill: AMBER, opacity: 0.1 }));
  }
  const pts = rows.map((r) => [x(r.slot * 10 + 5), y(r[field])]);
  const path = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join("");
  svg.append(node("path", { d: `${path}L${pts.at(-1)[0]},${y(0)}L${pts[0][0]},${y(0)}Z`, fill: power ? "rgba(18,165,138,.09)" : "rgba(56,119,232,.07)" }));
  svg.append(node("path", { d: path, fill: "none", stroke: color, "stroke-width": 2.5, "stroke-linejoin": "round", "stroke-linecap": "round" }));

  if (interval != null) {
    const r = rows.find((row) => row.slot === interval);
    if (r) svg.append(node("line", { x1: x(r.slot * 10 + 5), x2: x(r.slot * 10 + 5), y1: plot.y, y2: plot.y + plot.h, stroke: AMBER, "stroke-width": 1, "stroke-dasharray": "2 3" }));
  }
  if (!mini) {
    let peak = 0;
    values.forEach((v, i) => { if (v > values[peak]) peak = i; });
    svg.append(node("circle", { cx: pts[peak][0], cy: pts[peak][1], r: 4, fill: AMBER, stroke: "#fff", "stroke-width": 2 }));
  }

  const cross = node("line", { y1: plot.y, y2: plot.y + plot.h, stroke: "#9aa7b8", "stroke-width": 1, visibility: "hidden" });
  const dot = node("circle", { r: 4, fill: color, stroke: "#fff", "stroke-width": 2, visibility: "hidden" });
  svg.append(cross, dot);
  host.replaceChildren(svg);

  host.onpointermove = (e) => {
    const rect = host.getBoundingClientRect();
    const minute = x0 + ((e.clientX - rect.left - plot.x) / plot.w) * (x1 - x0);
    if (minute < x0 || minute > x1) { cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); return hideTip(); }
    const i = Math.min(rows.length - 1, Math.max(0, Math.floor((minute - x0) / 10)));
    const [px, py] = pts[i];
    cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
    dot.setAttribute("cx", px); dot.setAttribute("cy", py); dot.setAttribute("visibility", "visible");
    showTip(`${slotPeriod(rows[i].slot)} IST<br>${value(values[i], 2)} ${unit}`, rect.left + px, rect.top + py);
  };
  host.onpointerleave = () => { cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); hideTip(); };
}

function hourlyChart(host, hours, metric) {
  const field = { GHI: "ghi", "PV power": "pv", Energy: "energy" }[metric];
  const unit = { GHI: "W/m²", "PV power": "kW", Energy: "kWh" }[metric];
  const color = metric === "GHI" ? BLUE : TEAL;
  const values = hours.map((h) => h[field] ?? 0);
  const { svg, plot, y, H } = frameChart(host, { yMax: Math.max(...values), unit, xTitle: "Local time · IST" });
  const band = plot.w / 24.4;
  const x = (h) => plot.x + ((h + 0.7) / 24.4) * plot.w;
  const selected = state.view === "Day" ? null : state.hour;
  const axis = node("g", { class: "axis" });
  for (let h = 0; h < 24; h += plot.w < 380 ? 6 : 3) axis.append(node("text", { x: x(h), y: H - 22, "text-anchor": "middle" }, `${pad(h)}:00`));
  svg.append(axis);
  const barW = Math.min(24, band * 0.68);
  hours.forEach((h, i) => {
    const v = values[i], top = y(v), height = Math.max(0, y(0) - top);
    const cx = x(h.hour);
    const r = Math.min(3, height);
    const d = `M${cx - barW / 2},${y(0)}V${top + r}Q${cx - barW / 2},${top} ${cx - barW / 2 + r},${top}H${cx + barW / 2 - r}Q${cx + barW / 2},${top} ${cx + barW / 2},${top + r}V${y(0)}Z`;
    const bar = node("path", { class: "bar", d, fill: h.hour === selected ? AMBER : color });
    const hit = node("rect", { class: "hit bar", x: cx - band / 2, y: plot.y, width: band, height: plot.h });
    const tip = `${pad(h.hour)}:00–${pad(h.hour + 1)}:00 IST<br>${value(h[field], 2)} ${unit}`;
    for (const el of [bar, hit]) {
      el.addEventListener("pointermove", (e) => showTip(tip, e.clientX, host.getBoundingClientRect().top + top));
      el.addEventListener("pointerleave", hideTip);
      el.addEventListener("click", () => { hideTip(); setHour(h.hour); state.view = "Hour"; render(); });
    }
    svg.append(bar, hit);
  });
  host.replaceChildren(svg);
  host.onpointermove = null;
  host.onpointerleave = null;
}

/* ---------- Rendering (mirror dashboard/app.py) ---------- */

function setHour(hour) {
  state.hour = Math.max(0, Math.min(23, hour));
  state.interval = state.hour * 6;
  state.inspector = state.hour * 6;
}

function cards(s, scope) {
  const entries = [
    ["PEAK FORECAST GHI", value(s.peakGhi), "W/m²", "☀", "", scope],
    ["PEAK ESTIMATED PV", value(s.peakPv, 2), "kW", "↗", "teal", s.peakPv != null ? "GHI-based estimate" : "Set PV parameters to enable"],
    ["ESTIMATED ENERGY", value(s.energy, 2), "kWh", "ϟ", "teal", s.energy != null ? scope : "Set PV parameters to enable"],
    ["PEAK IRRADIANCE TIME", s.peakTime ?? "—", "IST", "◷", "amber", "Start of peak 10-minute period"],
    ["DAYTIME MEAN GHI", value(s.daytimeMean), "W/m²", "◒", "", "Daylight samples in this view"],
  ];
  $("kpis").innerHTML = entries.map(([label, num, unit, icon, color, note]) =>
    `<div class="solar-kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon ${color}">${icon}</span></div>` +
    `<div class="kpi-value">${num}<span class="kpi-unit">${unit}</span></div><div class="kpi-note">${note}</div></div>`).join("");
}

function setSegmented(container, options, current, onPick) {
  container.replaceChildren(...options.map((opt) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = opt; b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", opt === current);
    b.addEventListener("click", () => onPick(opt));
    return b;
  }));
}

function fillSelect(select, options, current, label) {
  select.replaceChildren(...options.map((v) => new Option(label(v), v, false, v === current)));
}

function render() {
  const day = state.day;
  const pv = pvParameters();
  const ready = pv != null;
  const frame = buildFrame(day, pv);
  const view = state.view;

  $("nav-overview").classList.toggle("active", view === "Day");
  $("nav-explorer").classList.toggle("active", view !== "Day");
  $("pv-notice").hidden = ready;
  $("scope-title").textContent = fmtDate(day.date, { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
  document.querySelectorAll("#view-control button").forEach((b) => b.setAttribute("aria-checked", b.dataset.view === view));

  $("drill").hidden = view === "Day";
  if (view !== "Day") {
    fillSelect($("hour-select"), [...Array(24).keys()], state.hour, (h) => `${pad(h)}:00–${pad(h + 1)}:00`);
    $("prev-hour").disabled = state.hour === 0;
    $("next-hour").disabled = state.hour === 23;
    if (Math.floor(state.interval / 6) !== state.hour) state.interval = state.hour * 6;
    $("interval-field").hidden = view !== "10-minute";
    $("interval-caption").hidden = view === "10-minute";
    fillSelect($("interval-select"), Array.from({ length: 6 }, (_, i) => state.hour * 6 + i), state.interval, slotPeriod);
  }

  const hour = view === "Day" ? null : state.hour;
  const interval = view === "10-minute" ? state.interval : null;
  const current = selectView(frame);
  const scope = { Day: "Complete 24-hour forecast", Hour: "Selected hour", "10-minute": "Selected 10-minute interval" }[view];
  cards(summary(current), scope);

  // Keep all six points visible when inspecting one ten-minute interval.
  const plotRows = view === "10-minute" ? frame.filter((r) => r.hour === state.hour) : current;
  profile($("ghi-chart"), plotRows, "ghi", { interval });
  $("pv-chart").hidden = !ready;
  $("pv-empty").hidden = ready;
  if (ready) {
    profile($("pv-chart"), plotRows, "pv", { interval });
    $("pv-caption").textContent = `${+pv.capacity.toFixed(4)} kWp DC · performance ratio ${pv.ratio.toFixed(2)} · no measured plant-power validation`;
  } else $("pv-caption").textContent = "";

  const choices = ["GHI", ...(ready ? ["PV power", "Energy"] : [])];
  if (!choices.includes(state.metric)) state.metric = "GHI";
  setSegmented($("metric-control"), choices, state.metric, (m) => { state.metric = m; render(); });
  hourlyChart($("hourly-chart"), hourlySummary(frame), state.metric);

  if (interval != null) state.inspector = interval;
  const options = view === "Day" ? [...Array(144).keys()] : frame.filter((r) => r.hour === state.hour).map((r) => r.slot);
  if (!options.includes(state.inspector)) state.inspector = options[0];
  fillSelect($("inspector-select"), options, state.inspector, (s) => `${slotStart(s)} IST`);
  const row = frame[state.inspector];
  $("inspector-time").innerHTML = `${slotStart(row.slot)} – ${slotEnd(row.slot)}<span class="kpi-unit">IST</span>`;
  $("inspector-date").textContent = `${fmtDate(day.date, { day: "2-digit", month: "long", year: "numeric" })} · interval ${row.slot + 1} of 144`;
  $("inspector-ghi").innerHTML = `${value(row.ghi, 2)} <span class="kpi-unit">W/m²</span>`;
  $("inspector-pv").innerHTML = `${ready ? value(row.pv, 3) : "—"} <span class="kpi-unit">kW</span>`;
  $("inspector-daylight").textContent = row.daylight ? "Daylight period" : "Outside the daylight evaluation window";

  $("overview-panel").hidden = view === "Day";
  if (view !== "Day") profile($("overview-chart"), frame, "ghi", { selectedHour: hour, interval, mini: true });

  $("details-summary").textContent = `Detailed forecast · ${current.length} intervals`;
  $("details-table").innerHTML =
    `<thead><tr><th>Period start (IST)</th><th>Period end (IST)</th><th>GHI forecast (W/m²)</th>${ready ? "<th>Estimated PV (kW)</th>" : ""}<th>Hour</th><th>Interval index</th></tr></thead><tbody>` +
    current.map((r) => `<tr><td>${day.date} ${slotStart(r.slot)}</td><td>${slotEnd(r.slot)}</td><td>${value(r.ghi, 2)}</td>${ready ? `<td>${value(r.pv, 3)}</td>` : ""}<td>${r.hour}</td><td>${r.slot}</td></tr>`).join("") +
    "</tbody>";
  $("download-caption").textContent = `${current.length} periods · timezone-aware timestamps · ${ready ? "GHI and estimated PV" : "GHI forecasts"}`;
  state.current = current;
  state.ready = ready;
}

/* ---------- CSV (mirror calculations.csv_bytes) ---------- */

function isoLocal(date, slot) {
  const d = parseDate(date);
  d.setMinutes(slot * 10);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:00+05:30`;
}

function downloadCsv() {
  const date = state.day.date, ready = state.ready;
  const header = ["timestamp", "interval_end", "ghi_forecast_wm2", ...(ready ? ["pv_power_kw"] : []), "hour", "interval_index", "daylight"];
  const lines = [header.join(",")].concat(state.current.map((r) => [
    isoLocal(date, r.slot), isoLocal(date, r.slot + 1), r.ghi.toFixed(6), ...(ready ? [r.pv.toFixed(6)] : []),
    r.hour, r.slot, r.daylight ? "True" : "False"].join(",")));
  const url = URL.createObjectURL(new Blob(["﻿" + lines.join("\n") + "\n"], { type: "text/csv" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `mumbai-solar-${date}-${state.view.toLowerCase()}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Wiring ---------- */

function resetScope() {
  state.view = "Day";
  setHour(12);
}

function selectDate(iso) {
  if (!state.byDate.has(iso)) {
    $("date-input").value = state.day.date;
    return;
  }
  state.day = state.byDate.get(iso);
  $("date-input").value = iso;
  history.replaceState(null, "", `?date=${iso}`);
  resetScope();
  render();
}

function init(data) {
  state.days = data.days;
  data.days.forEach((d) => state.byDate.set(d.date, d));
  const first = data.days[0].date, last = data.days.at(-1).date;
  $("archive-title").textContent = `${data.days.length} forecast days available`;
  $("archive-range").textContent = `${fmtDate(first, { day: "2-digit", month: "short", year: "numeric" })} – ${fmtDate(last, { day: "2-digit", month: "short", year: "numeric" })}`;
  const input = $("date-input");
  input.min = first; input.max = last;
  input.addEventListener("change", () => selectDate(input.value));

  $("reset").addEventListener("click", () => { resetScope(); render(); });
  $("nav-overview").addEventListener("click", () => { state.view = "Day"; render(); });
  $("nav-explorer").addEventListener("click", () => { state.view = "Hour"; render(); });
  document.querySelectorAll("#view-control button").forEach((b) => b.addEventListener("click", () => { state.view = b.dataset.view; render(); }));
  $("back-day").addEventListener("click", () => { state.view = "Day"; render(); });
  $("hour-select").addEventListener("change", (e) => { setHour(+e.target.value); render(); });
  $("prev-hour").addEventListener("click", () => { setHour(state.hour - 1); render(); });
  $("next-hour").addEventListener("click", () => { setHour(state.hour + 1); render(); });
  $("interval-select").addEventListener("change", (e) => { state.interval = +e.target.value; render(); });
  $("inspector-select").addEventListener("change", (e) => {
    const slot = +e.target.value;
    state.interval = slot; state.hour = Math.floor(slot / 6); state.inspector = slot; state.view = "10-minute";
    render();
  });
  ["pv-capacity", "pv-ratio"].forEach((id) => $(id).addEventListener("input", render));
  $("pv-clear").addEventListener("click", () => { $("pv-capacity").value = ""; $("pv-ratio").value = ""; render(); });
  $("download").addEventListener("click", downloadCsv);
  let timer;
  addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(render, 120); });

  const requested = new URLSearchParams(location.search).get("date");
  state.day = state.byDate.get(requested) ?? state.byDate.get(last);
  input.value = state.day.date;
  render();
}

fetch("data/forecasts.json")
  .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(init)
  .catch((error) => {
    console.error(error);
    $("archive-title").textContent = "Forecast data unavailable";
    const msg = document.createElement("div");
    msg.className = "load-error";
    msg.textContent = "Forecast data is temporarily unavailable. Please refresh the page to retry.";
    document.querySelector(".scope").before(msg);
  });
