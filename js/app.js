"use strict";
/* Photo Hub – everything runs locally in the browser. */

/* ============ helpers ============ */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const COLORS = ["#4f46e5", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#84cc16", "#f97316"];
const MEDIA = /\.(jpe?g|png|gif|heic|heif|webp|bmp|tiff?|dng|raw|arw|cr2|nef|mp4|mov|m4v|avi|3gp|mkv|webm|mpe?g|mts)$/i;
const VIDEO = /\.(mp4|mov|m4v|avi|3gp|mkv|webm|mpe?g|mts)$/i;
const DECODABLE = /\.(jpe?g|png|webp|gif|bmp)$/i;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtBytes = b => { if (b < 1024) return b + " B"; const u = ["KB", "MB", "GB", "TB"]; let i = -1; do { b /= 1024; i++; } while (b >= 1024 && i < 3); return b.toFixed(b < 10 ? 2 : 1) + " " + u[i]; };
const fmtMon = t => { const d = new Date(t); return MONTHS[d.getMonth()] + " " + d.getFullYear(); };
const fmtDay = t => new Date(t).toISOString().slice(0, 10);
const num = n => n.toLocaleString();
const dirOf = p => { const i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); };
const baseOf = p => p.slice(p.lastIndexOf("/") + 1);
const color = i => COLORS[i % COLORS.length];
function toast(msg) { const t = $("#toast"); t.setAttribute("role", "status"); t.setAttribute("aria-live", "polite"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 3500); }

/* ============ persistence (IndexedDB) ============ */
const DB = {
  _db: null,
  open() { return this._db ||= new Promise((res, rej) => { const r = indexedDB.open("photohub", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async get(k) { const db = await this.open(); return new Promise((res, rej) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  async set(k, v) { return this.setMany([[k, v]], []); },
  async del(k) { return this.setMany([], [k]); },
  async setMany(puts, dels) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction("kv", "readwrite"), st = t.objectStore("kv"); puts.forEach(([k, v]) => st.put(v, k)); dels.forEach(k => st.delete(k)); t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); }
};
let state = { accounts: [], people: {}, opts: { similar: true, faces: false, add: false, thumbs: true }, done: {}, routine: {}, upQueue: {} };
let saveT; const _saved = { ids: new Set(), refs: new Map() };
/* Saved per account: the small "meta" record plus one record per account's file list, rewritten only when that list changed. */
async function persist() {
  if (state.demo) return;
  const { accounts, ...rest } = state, puts = [["meta", { ...rest, accounts: accounts.map(({ files, ...a }) => ({ ...a, nfiles: files.length })) }]], dels = [];
  for (const a of accounts) if (_saved.refs.get(a.id) !== a.files) puts.push(["acc:" + a.id, a.files]);
  for (const id of _saved.ids) if (!accounts.some(a => a.id === id)) dels.push("acc:" + id);
  await DB.setMany(puts, dels); accounts.forEach(a => _saved.refs.set(a.id, a.files)); _saved.ids = new Set(accounts.map(a => a.id));
}
const save = () => { if (state.demo) return; clearTimeout(saveT); saveT = setTimeout(() => persist().catch(e => toast("Could not save: " + e)), 250); };
const saveNow = () => { clearTimeout(saveT); return persist(); };
async function loadState() {
  const meta = await DB.get("meta");
  if (meta) { for (const a of meta.accounts) { a.files = (await DB.get("acc:" + a.id)) || []; delete a.nfiles; _saved.refs.set(a.id, a.files); } _saved.ids = new Set(meta.accounts.map(a => a.id)); Object.assign(state, meta); return; }
  const old = await DB.get("state");               // single-record format of earlier versions
  if (old) { Object.assign(state, old); await persist(); await DB.del("state"); return; }
  migrateV1();
}
async function init() {
  try { await loadState(); } catch (e) { toast("Saved data unavailable: " + e); }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(ok => { state.persisted = ok; }).catch(() => { });
  state.accounts.forEach(a => applyDateTrust(a));
  state.opts ||= { similar: true, faces: false, add: false }; state.opts.thumbs ??= true; state.people ||= {}; state.done ||= {}; state.routine ||= {}; state.upQueue ||= {};
  buildNav(); go("overview");
}
function migrateV1() { // first prototype stored its index in localStorage
  try { const o = JSON.parse(localStorage.getItem("photohub.v1")); if (o && o.accounts) state.accounts = o.accounts.map(a => ({ lastLogin: "", email: "", ...a, files: a.files.map(f => ({ k: VIDEO.test(f.n) ? "v" : "p", p: f.n, ph: "", ...f })) })); } catch (e) { }
}

/* ============ derived data ============ */
const _uq = new WeakMap(), _al = new WeakMap();
/* Takeout lists a photo once under "Photos from YYYY" and again in each album it belongs to. Inside one account
   those are the same library item, so counts, sizes and duplicates use one record per content hash. */
function uniqFiles(a) {
  let u = _uq.get(a.files); if (u) return u;
  const names = new Set(a.files.map(f => f.p || f.n)); const isEd = f => /-edited(\.[^.]+)$/i.test(f.n) && names.has((f.p || f.n).replace(/-edited(\.[^.\/]+)$/i, "$1"));
  const m = new Map(); for (const f of a.files) { if (isEd(f)) continue; const k = f.h.startsWith("err-") ? f.p : f.h, c = m.get(k); if (!c || (!c.o && f.o)) m.set(k, f); }
  u = [...m.values()]; _uq.set(a.files, u); return u;
}
function albumsOf(a, h) { let m = _al.get(a.files); if (!m) { m = new Map(); for (const f of a.files) if (f.o) { const l = m.get(f.h) || []; if (!l.includes(f.o)) l.push(f.o); m.set(f.h, l); } _al.set(a.files, m); } return m.get(h) || []; }
let _dc = null;
const sig = () => state.accounts.map(a => a.id + ":" + a.files.length + ":" + (a.usedGB) + ":" + (a.totalGB)).join("|");
function derived() {
  const key = sig() + "|" + state.opts.similar;
  if (_dc && _dc.key === key) return _dc;
  const exact = new Map();
  for (const a of state.accounts) uniqFiles(a).forEach(f => { if (f.h.startsWith("err-")) return; let g = exact.get(f.h); if (!g) exact.set(f.h, g = []); g.push({ acc: a, f }); });
  const free = a => a.totalGB - a.usedGB;
  const groups = [...exact.values()].filter(g => g.length > 1).map(g => g.sort((x, y) => (!!y.f.o - !!x.f.o) || (free(y.acc) - free(x.acc)))).sort((a, b) => b[0].f.s * (b.length - 1) - a[0].f.s * (a.length - 1));
  const perAcc = {}; let wasted = 0, cross = 0;
  for (const g of groups) { for (const e of g.slice(1)) { perAcc[e.acc.id] = (perAcc[e.acc.id] || 0) + e.f.s; wasted += e.f.s; } if (new Set(g.map(e => e.acc.id)).size > 1) cross++; }
  _dc = { key, exact, groups, perAcc, wasted, cross, similar: null };
  return _dc;
}
function similarGroups() {
  const d = derived(); if (d.similar) return d.similar;
  const reps = []; // one representative per exact hash that has a perceptual hash
  for (const g of d.exact.values()) { const e = g.find(x => x.f.ph); if (e) reps.push({ ...e, copies: g.length, big: BigInt("0x" + e.f.ph) }); }
  const par = reps.map((_, i) => i); const find = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const W = [11, 11, 11, 11, 10, 10], TH = 5, buckets = new Map();
  const pop = v => { let c = 0; while (v) { v &= v - 1n; c++; } return c; };
  reps.forEach((r, i) => { let sh = 0n; W.forEach((w, c) => { const key = c + ":" + ((r.big >> sh) & ((1n << BigInt(w)) - 1n)); sh += BigInt(w); let b = buckets.get(key); if (!b) buckets.set(key, b = []); b.push(i); }); });
  for (const b of buckets.values()) { if (b.length > 250) continue; for (let x = 0; x < b.length; x++) for (let y = x + 1; y < b.length; y++) if (pop(reps[b[x]].big ^ reps[b[y]].big) <= TH) par[find(b[x])] = find(b[y]); }
  const m = new Map(); reps.forEach((r, i) => { const k = find(i); let g = m.get(k); if (!g) m.set(k, g = []); g.push(r); });
  const groups = [...m.values()].filter(g => g.length > 1).map(g => g.sort((a, b) => b.f.s - a.f.s));
  groups.sort((a, b) => b.slice(1).reduce((s, e) => s + e.f.s, 0) - a.slice(1).reduce((s, e) => s + e.f.s, 0));
  d.similar = { groups, wasted: groups.reduce((s, g) => s + g.slice(1).reduce((t, e) => t + e.f.s, 0), 0) };
  return d.similar;
}
function accStats(a) {
  const f = uniqFiles(a); let p = 0, v = 0, pb = 0, vb = 0, min = Infinity, max = -Infinity;
  for (const x of f) { if (x.k === "v") { v++; vb += x.s; } else { p++; pb += x.s; } if (x.y && x.t < min) min = x.t; if (x.y && x.t > max) max = x.t; }
  return { p, v, pb, vb, bytes: pb + vb, min, max, n: f.length, copies: a.files.length - f.length };
}
function loginInfo(a) {
  if (!a.lastLogin) return { cls: "mute", label: "Not set", days: null };
  const days = Math.floor((Date.now() - new Date(a.lastLogin).getTime()) / 864e5);
  if (days < 0) return { cls: "ok", label: "Today", days: 0 };
  if (days <= 180) return { cls: "ok", label: days + " days ago", days };
  if (days <= 540) return { cls: "warn", label: Math.round(days / 30) + " months ago", days };
  return { cls: "bad", label: (days / 365).toFixed(1) + " years ago", days };
}

/* ============ navigation ============ */
const ICONS = {
  overview: '<path d="M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z"/>',
  accounts: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  timeline: '<path d="M4 6h16M4 12h10M4 18h13"/>',
  duplicates: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 012-2h10"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><circle cx="17" cy="9" r="2.5"/><path d="M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 14.5c3 0 6 1.5 6 4.5"/>',
  consolidate: '<path d="M4 7l8-4 8 4-8 4zM4 12l8 4 8-4M4 17l8 4 8-4"/>',
  memories: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  enhance: '<path d="M4 20l6-6M14 4l1.5 3L19 8.5 15.5 10 14 13l-1.5-3L9 8.5 12.5 7zM18 15l.8 1.7L20.5 17.5l-1.7.8L18 20l-.8-1.7L15.5 17.5l1.7-.8z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  cleanup: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5"/>',
  plan: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4M8 14h3M13 14h3"/>',
  data: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'
};
const VIEWS = [["overview", "Overview"], ["accounts", "Accounts & scan"], ["search", "Search"], ["memories", "Memories"], ["timeline", "Year × Occasion"], ["duplicates", "Duplicates"], ["cleanup", "Cleanup"], ["plan", "Year plan"], ["people", "People"], ["enhance", "Upscale"], ["consolidate", "Consolidate"], ["data", "Backup & data"]];
let view = "overview";
function buildNav() {
  $("#nav").innerHTML = VIEWS.map(([k, l]) => `<button data-v="${k}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>${l}${k === "accounts" ? '<span class="cnt" id="accCnt"></span>' : ""}</button>`).join("");
  $("#nav").onclick = e => { const b = e.target.closest("button"); if (b) go(b.dataset.v); };
  $("#addTop").onclick = () => { go("accounts"); setTimeout(() => $("#accName")?.focus(), 30); };
}
const TITLES = {
  overview: ["Overview", "All your Google accounts at a glance"], accounts: ["Accounts & scan", "Add accounts, enter storage and scan Takeout exports"],
  timeline: ["Year × Occasion", "What each account holds, by year and album"], duplicates: ["Duplicates", "Exact and visually similar copies across all accounts"],
  people: ["People", "Follow each person through the years"], consolidate: ["Consolidate", "Plan a single, organised, de-duplicated library"],
  search: ["Search", "Find any photo or video across every account"], cleanup: ["Cleanup", "Biggest files, screenshots and what-if free space"], plan: ["Year plan", "Which years should live in which account"],
  memories: ["Memories", "On this day and your year in review"],
  enhance: ["Upscale", "Make small or soft photos bigger and crisper"],
  data: ["Backup & data", "Back up, export or clear your saved data"]
};
function go(v, focus) {
  view = v; if (/^(plan|duplicates|cleanup)$/.test(v) && state.accounts.length && !state.demo) { state.done = state.done || {}; if (!state.done.guideReview) { state.done.guideReview = true; save(); } }
  document.querySelectorAll("#nav button").forEach(b => { b.classList.toggle("on", b.dataset.v === v); if (b.dataset.v === v) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  $("#vt").textContent = TITLES[v][0]; $("#vs").textContent = TITLES[v][1];
  const c = $("#accCnt"); if (c) c.textContent = state.accounts.length || "";
  render();
  if (focus) setTimeout(() => { const t = document.getElementById(focus); if (t) { t.scrollIntoView({ behavior: "smooth", block: "center" }); t.classList.add("flash"); setTimeout(() => t.classList.remove("flash"), 2600); } }, 60);
  else scrollTo(0, 0);
}
document.addEventListener("click", e => { const a = e.target.closest("[data-go]"); if (a) { e.preventDefault(); go(a.dataset.go, a.dataset.focus); } });
const goLink = (v, focus, text) => `<a href="#" data-go="${v}"${focus ? ` data-focus="${focus}"` : ""}>${text}</a>`;
function render() { const bn = $("#demoBar"); if (bn) bn.remove(); if (state.demo) { const d = document.createElement("div"); d.id = "demoBar"; d.className = "alert info"; d.style.margin = "0 28px"; d.innerHTML = '<span><b>Demo mode.</b> Everything below is made-up sample data. <a href="#" id="exitDemo">Exit demo</a> and add your own accounts.</span>'; $(".top").after(d); $("#exitDemo").onclick = e => { e.preventDefault(); exitDemo(); }; } ({ overview: rOverview, accounts: rAccounts, timeline: rTimeline, duplicates: rDuplicates, people: rPeople, consolidate: rConsolidate, data: rData, search: rSearch, cleanup: rCleanup, plan: rPlan, enhance: rEnhance, memories: rMemories })[view](); const c = $("#accCnt"); if (c) c.textContent = state.accounts.length || ""; labelControls(); }
function labelControls() { // give every unlabeled form control an accessible name
  const names = { totalGB: "Total storage (GB)", usedGB: "Used storage (GB)", lastLogin: "Last sign-in date", planCost: "Plan cost" };
  $("#view").querySelectorAll("input:not([type=hidden]),select,textarea").forEach(e => { if (e.getAttribute("aria-label") || e.closest("label") || (e.id && document.querySelector(`label[for="${e.id}"]`))) return; const row = e.closest("tr,.acc,.card"), h = row && row.querySelector("b,h2,h3"); const base = names[e.dataset.k] || e.placeholder || e.title || e.name || e.id || e.type; e.setAttribute("aria-label", base + (e.dataset.k && h ? " – " + h.textContent.trim().slice(0, 40) : "")); });
}
function demoState() {
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const day = 864e5, now = Date.now(), ago = d => new Date(now - d * day).toISOString().slice(0, 10);
  const defs = [["priya.family@gmail.com", 100, 71.4, 10, 2009, 2026, 2600], ["amma.photos@gmail.com", 15, 14.6, 40, 2012, 2022, 1500], ["appa.kulkarni@gmail.com", 15, 9.8, 300, 2010, 2019, 1100], ["srinu.k@gmail.com", 15, 13.9, 700, 2011, 2024, 1900], ["kids.moments@gmail.com", 30, 22.1, 60, 2018, 2026, 1700]];
  const occ = { 0: ["Diwali", "Goa Trip 2019", "Wedding Anniversary", "Ooty Summer", "Birthday Party"], 1: ["Ganesh Chaturthi", "Temple Visit", "Family Reunion"], 2: ["Retirement Party", "Kashi Yatra", "Garden"], 3: ["Office Offsite", "Europe Trip", "Road Trip", "Diwali"], 4: ["School Annual Day", "Beach Holiday", "Birthday Party", "Science Fair"] };
  const hx = () => { let v = 0n; for (let i = 0; i < 4; i++) v = (v << 16n) | BigInt(ri(0, 65535)); return v.toString(16).padStart(16, "0"); };
  const accounts = defs.map((d, ai) => ({ id: "demo" + ai, name: d[0], totalGB: d[1], usedGB: d[2], lastLogin: ago(d[3]), files: [], scannedAt: now - ri(1, 6) * day, analysis: 2 }));
  const all = [];
  accounts.forEach((a, ai) => { const [, , , , y0, y1, n] = defs[ai];
    for (let i = 0; i < n; i++) { const y = ri(y0, y1), vid = rnd() < 0.08, t = new Date(y, ri(0, 11), ri(1, 28), ri(8, 20)).getTime(), album = rnd() < 0.45 ? occ[ai][ri(0, occ[ai].length - 1)] + (rnd() < .5 ? " " + y : "") : "";
      const h = "d" + ai + "x" + i + "-" + ri(1e6, 9e6), f = { n: (vid ? "VID_" : "IMG_") + (20000 + i) + (vid ? ".mp4" : ".jpg"), s: vid ? ri(8, 90) * 1e6 : ri(1, 6) * 1e6, t, y, o: album, h, ph: vid ? "" : hx(), k: vid ? "v" : "p", p: "demo/" + i, src: "meta", bl: vid ? undefined : (rnd() < 0.06 ? Math.round(rnd() * 25 * 10) / 10 : Math.round((40 + rnd() * 260) * 10) / 10), th: vid ? "" : "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${ri(0, 360)},65%,62%)"/><stop offset="1" stop-color="hsl(${ri(0, 360)},60%,42%)"/></linearGradient></defs><rect width="64" height="48" fill="url(#g)"/><circle cx="${ri(14, 50)}" cy="${ri(10, 36)}" r="${ri(5, 11)}" fill="rgba(255,255,255,.55)"/></svg>`) };
      a.files.push(f); all.push([ai, f]); } });
  accounts.forEach(a => { const base = a.files.filter(f => f.ph).slice(); for (let i = 0; i < base.length * 0.08; i++) { const f = { ...base[ri(0, base.length - 1)] }; f.o = occ[accounts.indexOf(a)][ri(0, occ[accounts.indexOf(a)].length - 1)]; a.files.push(f); } });
  // copies of the primary account's photos inside other accounts, and a few look-alikes
  const prim = all.filter(([ai]) => ai === 0);
  accounts.slice(1).forEach((a, k) => { for (let i = 0; i < 150 + k * 40; i++) { const f = { ...prim[ri(0, prim.length - 1)][1] }; f.o = rnd() < .5 ? "" : f.o; a.files.push(f); } });
  accounts.forEach((a, ai) => { const imgs = a.files.filter(f => f.ph); for (let i = 0; i < 60; i++) { const src = imgs[ri(0, imgs.length - 1)], c = { ...src, h: src.h + "-r" + i, s: Math.round(src.s * 0.35), ph: (BigInt("0x" + src.ph) ^ (1n << BigInt(ri(0, 63)))).toString(16).padStart(16, "0") }; a.files.push(c); } });
  return { accounts, people: {}, opts: { similar: true, faces: false, add: false, thumbs: true }, done: {}, routine: {}, lastBackup: now, demo: true };
}
const APP_VERSION = "1.0.0";
function guideCard() {
  if (state.guideOff) return "";
  const A = state.accounts, steps = [
    ["Add each Google account", A.length > 0, "accounts"],
    ["Request a Takeout export for each (Google Photos only) at takeout.google.com", A.some(a => a.files.length), "accounts"],
    ["Enter used / total storage and last sign-in per account", A.length > 0 && A.every(a => a.totalGB > 0 && a.usedGB > 0), "accounts"],
    ["Scan the Takeout folder or .zip for each account", A.length > 0 && A.every(a => a.files.length), "accounts"],
    ["Review duplicates, the year plan and cleanup", !!(state.done && state.done.guideReview), "plan"]];
  const n = steps.filter(x => x[1]).length;
  return `<div class="card"><div class="row" style="justify-content:space-between"><h2>Getting started · ${n}/${steps.length}</h2><button class="btn ghost" id="guideOff">Dismiss</button></div><ol class="guide">${steps.map(([t, ok, v]) => `<li class="${ok ? "ok" : ""}">${ok ? "✓ " : ""}${goLink(v, "", t)}</li>`).join("")}</ol></div>`;
}
const emptyState = (msg) => guideCard() + `<div class="card empty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="var(--mute)" stroke-width="1.5"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="12" cy="12" r="3.2"/></svg><h3>Nothing here yet</h3><p>${msg}</p><div class="row" style="justify-content:center"><button class="btn" onclick="go('accounts')">Go to Accounts & scan</button>${state.accounts.length ? "" : '<button class="btn ghost" onclick="startDemo()">Explore with demo data</button>'}</div></div>`;
function startDemo() { state = demoState(); _dc = null; go("overview"); toast("Demo mode – this is made-up data, nothing is saved."); }
function exitDemo() { state = { accounts: [], people: {}, opts: { similar: true, faces: false, add: false, thumbs: true }, done: {}, routine: {} }; _dc = null; go("overview"); }

/* ============ Overview dashboard ============ */
function rOverview() {
  const el = $("#view"), A = state.accounts;
  if (!A.length) { el.innerHTML = emptyState("Add your Google accounts and scan a Takeout export for each one to build your dashboard."); return; }
  const d = derived(), st = A.map(accStats);
  const tot = A.reduce((s, a) => s + a.totalGB, 0), used = A.reduce((s, a) => s + a.usedGB, 0);
  const P = st.reduce((s, x) => s + x.p, 0), V = st.reduce((s, x) => s + x.v, 0);
  const mins = st.filter(x => x.n).map(x => x.min), maxs = st.filter(x => x.n).map(x => x.max);
  const range = mins.length ? fmtMon(Math.min(...mins)) + " – " + fmtMon(Math.max(...maxs)) : "–";
  const sim = state.opts.similar ? similarGroups().wasted : 0;
  // alerts
  const al = [];
  A.forEach(a => {
    const pct = a.totalGB ? a.usedGB / a.totalGB * 100 : 0, li = loginInfo(a);
    if (pct >= 95) al.push(["bad", `<b>${esc(a.name)}</b> is ${pct.toFixed(0)}% full – only ${(a.totalGB - a.usedGB).toFixed(1)} GB left.`]);
    else if (pct >= 80) al.push(["warn", `<b>${esc(a.name)}</b> is ${pct.toFixed(0)}% full.`]);
    if (li.days != null && li.days > 540) al.push(["bad", `<b>${esc(a.name)}</b> last signed in ${li.label}. Google may delete the content of accounts inactive for 2 years – sign in soon.`]);
    else if (li.days == null) al.push(["info", `Set the last sign-in date for <b>${esc(a.name)}</b> to track inactivity risk – ${goLink("accounts", "row-" + a.id, "open this account")}.`]);
    if (!a.files.length) al.push(["info", `<b>${esc(a.name)}</b> has not been scanned yet – ${goLink("accounts", "row-" + a.id, "scan it now")}.`]);
    else if (a.analysis !== 2 && !state.demo) al.push(["info", `<b>${esc(a.name)}</b> was scanned with an older version – rescan to enable blur detection, thumbnails and similar-photo matching: ${goLink("accounts", "row-" + a.id, "rescan")}.`]);
  });
  if (!state.demo) {
    const stale = A.filter(a => a.files.length && Date.now() - a.scannedAt > 180 * 864e5);
    if (stale.length) al.push(["info", `${stale.map(a => `<b>${esc(a.name)}</b>`).join(", ")} ${stale.length > 1 ? "were" : "was"} last scanned over 6 months ago – request a fresh Takeout and ${goLink("accounts", "row-" + stale[0].id, "rescan")} to pick up new photos.`]);
    if (A.some(a => a.files.length) && (!state.lastBackup || Date.now() - state.lastBackup > 30 * 864e5)) al.push(["warn", `No backup in the last 30 days. Your index lives only in this browser – ${goLink("data", "bSave", "save a backup")}.`]);
  }
  if (d.cross) al.push(["warn", `${num(d.cross)} ${d.cross === 1 ? "photo exists" : "photos exist"} in more than one account. Deleting extras frees ${fmtBytes(d.wasted)}.`]);
  el.innerHTML = guideCard() + `
  <div class="grid kpis">
    <div class="kpi"><div class="l">Accounts</div><div class="v">${A.length}</div><div class="d">${A.filter(a => a.files.length).length} scanned</div></div>
    <div class="kpi"><div class="l">Photos</div><div class="v">${num(P)}</div><div class="d">${num(V)} videos</div></div>
    <div class="kpi"><div class="l">Free space</div><div class="v">${Math.max(0, tot - used).toFixed(1)} GB</div><div class="d">of ${tot} GB · ${used.toFixed(1)} GB used</div></div>
    <div class="kpi"><div class="l">Date range</div><div class="v" style="font-size:18px;padding-top:6px">${range}</div><div class="d">${mins.length ? (new Date(Math.max(...maxs)).getFullYear() - new Date(Math.min(...mins)).getFullYear() + 1) + " years covered" : ""}</div></div>
    <div class="kpi"><div class="l">Reclaimable</div><div class="v">${fmtBytes(d.wasted)}</div><div class="d">exact duplicates${sim ? " · +" + fmtBytes(sim) + " similar" : ""}</div></div>
  </div>
  ${al.length ? `<div>${al.slice(0, 8).map(([c, m]) => `<div class="alert ${c}"><span>${m}</span></div>`).join("")}</div>` : ""}
  <div class="grid accs">${A.map((a, i) => accCard(a, st[i], i, d)).join("")}</div>
  <div class="card" style="margin-top:16px"><h2>Photos & videos per year</h2><p class="sub">Stacked by account</p>${yearChart(A)}</div>${routineCard()}<div class="row noprint"><button class="btn ghost" onclick="window.print()">Print / save report as PDF</button></div>`;
  wireRoutine();
}
function accCard(a, s, i, d) {
  const pct = a.totalGB ? Math.min(100, a.usedGB / a.totalGB * 100) : 0, cls = pct >= 95 ? "full" : pct >= 80 ? "hi" : "", li = loginInfo(a);
  const occ = new Set(a.files.map(f => f.o).filter(Boolean)).size;
  return `<div class="acc" style="--c:${color(i)}">
   <div class="acc-h"><div class="acc-t"><div class="avatar">${esc(a.name[0] || "?").toUpperCase()}</div><div><b>${esc(a.name)}</b><small>${a.files.length ? "scanned " + new Date(a.scannedAt).toLocaleDateString() : "not scanned"}</small></div></div>
     <span class="pill ${li.cls}" title="Last sign-in (entered manually)">${li.cls === "mute" ? "Login ?" : "Login " + li.label}</span></div>
   ${quotaBar(a, s, cls, pct)}
   <div class="mrow"><span>${a.usedGB} GB used of ${a.totalGB} GB</span><span><b>${Math.max(0, a.totalGB - a.usedGB).toFixed(1)} GB free</b></span></div>
   <div class="stats"><div><span>Photos</span><b>${num(s.p)}</b></div><div><span>Videos</span><b>${num(s.v)}</b></div><div><span>Indexed size</span><b>${fmtBytes(s.bytes)}</b></div></div>
   <div class="facts"><div>📅 <b>${s.n ? fmtMon(s.min) + " – " + fmtMon(s.max) : "–"}</b></div>
     <div>🗂 ${occ} ${occ === 1 ? "album" : "albums"}${s.copies ? ` · ${num(s.copies)} album copies counted once` : ""}</div>
     <div>♻️ ${fmtBytes(d.perAcc[a.id] || 0)} reclaimable from duplicates</div>${a.lastDiff ? `<div>🆕 <b>+${num(a.lastDiff.added)}</b> new, −${num(a.lastDiff.removed)} gone since the previous scan</div>` : ""}</div></div>`;
}
function quotaBar(a, s, cls, pct) {
  const GBp = s.pb / GIB, GBv = s.vb / GIB, tot = a.totalGB || 1;
  if (!s.n || !a.usedGB) return `<div class="meter ${cls}"><i style="width:${pct}%"></i></div>`;
  const other = Math.max(0, a.usedGB - GBp - GBv), w = x => Math.min(100, x / tot * 100).toFixed(2);
  return `<div class="meter seg ${cls}" title="Estimated split of the used space"><i class="sp" style="width:${w(GBp)}%"></i><i class="sv" style="width:${w(GBv)}%"></i><i class="so" style="width:${w(other)}%"></i></div>
   <div class="legend" style="margin:2px 0 6px"><span><i style="background:var(--brand)"></i>Photos ${GBp.toFixed(1)} GB</span><span><i style="background:#0ea5e9"></i>Videos ${GBv.toFixed(1)} GB</span><span><i style="background:#cbd5e1"></i>${other > 0.05 ? "Other " + other.toFixed(1) + " GB" : "Other 0"}</span></div>${GBp + GBv > a.usedGB * 1.15 ? `<div class="mute" style="font-size:12px;margin-bottom:4px">Indexed photos exceed the used space – Storage saver compression, or used GB needs updating.</div>` : ""}`;
}
function yearChart(A) {
  const cnt = new Map(); A.forEach((a, ai) => uniqFiles(a).forEach(f => { let r = cnt.get(f.y); if (!r) cnt.set(f.y, r = A.map(() => 0)); r[ai]++; }));
  if (!cnt.size) return '<p class="mute">Scan an account to see the chart.</p>';
  const undated = (cnt.get(0) || []).reduce((s, x) => s + x, 0); cnt.delete(0); if (!cnt.size) return `<p class="mute">${undated ? num(undated) + " files have no reliable date." : "Scan an account to see the chart."}</p>`;
  const ys = [...cnt.keys()].sort((a, b) => a - b), full = []; for (let y = ys[0]; y <= ys[ys.length - 1]; y++) full.push(y);
  const W = 900, H = 240, L = 44, B = 26, T = 8, bw = (W - L) / full.length, max = Math.max(...[...cnt.values()].map(r => r.reduce((s, x) => s + x, 0)));
  const raw = Math.max(1, max) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(v => v >= raw), top = step * 4;
  let g = ""; for (let k = 0; k <= 4; k++) { const v = top * k / 4, y = H - B - (H - B - T) * k / 4; g += `<line class="grid" x1="${L}" x2="${W}" y1="${y}" y2="${y}"/><text x="${L - 6}" y="${y + 4}" text-anchor="end">${num(Math.round(v))}</text>`; }
  let bars = "";
  full.forEach((y, xi) => { const r = cnt.get(y) || A.map(() => 0); let yy = H - B; r.forEach((c, ai) => { const h = c / top * (H - B - T); if (h <= 0) return; yy -= h; bars += `<rect x="${L + xi * bw + bw * .15}" y="${yy}" width="${bw * .7}" height="${h}" rx="2" fill="${color(ai)}"><title>${y} · ${esc(A[ai].name)}: ${num(c)}</title></rect>`; });
    if (full.length < 26 || xi % 2 === 0) bars += `<text x="${L + xi * bw + bw / 2}" y="${H - 8}" text-anchor="middle">${y}</text>`; });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Files per year">${g}${bars}</svg><div class="legend">${A.map((a, i) => `<span><i style="background:${color(i)}"></i>${esc(a.name)}</span>`).join("")}</div>${undated ? `<p class="mute" style="margin:8px 0 0">${num(undated)} files without a reliable date are not shown (${goLink("timeline", "", "see Undated")}).</p>` : ""}`;
}

/* ============ Accounts & scan ============ */
let job = null, pickFor = null;
function rAccounts() {
  const el = $("#view"), A = state.accounts;
  el.innerHTML = `
  <div id="jobbox">${jobHtml()}</div>
  <div class="card"><h2>Add a Google account</h2><p class="sub">Use any label you recognise – an email address works well.</p>
    <div class="row"><input type="text" id="accName" placeholder="name@gmail.com" size="32"><button class="btn" id="addAcc">Add account</button></div></div>
  <div class="card"><h2>Scan options</h2>
    <div class="row" style="gap:22px">
      <label id="oSimL"><input type="checkbox" id="oSim" ${state.opts.similar ? "checked" : ""}> Find visually similar photos (slower)</label>
      <label id="oTrustL"><input type="checkbox" id="oTrust" ${state.opts.trustMtime ? "checked" : ""}> Trust file modified dates when a photo has no date (off = such files are "Undated")</label>
      <label id="oFaceL"><input type="checkbox" id="oFace" ${state.opts.faces ? "checked" : ""}> Detect faces (for the People page; loads ~7 MB of bundled models, needs the hosted site)</label>
      <label><input type="checkbox" id="oThumb" ${state.opts.thumbs ? "checked" : ""}> Store small thumbnails (uses more browser storage)</label>
      <label><input type="checkbox" id="oAdd" ${state.opts.add ? "checked" : ""}> Add to existing index instead of replacing</label></div></div>
  <div class="card" id="nineCard"><h2>Pull storage from 9Drive <span class="pill mute">optional</span></h2>
    <p class="sub">If you run <a href="https://github.com/zenhosta/9drive" target="_blank" rel="noopener">9Drive</a>, import the real total / used / free space of every Google account connected to it instead of typing it. Existing accounts are matched by email; new ones are added.</p>
    <div class="row"><input type="text" id="nUrl" placeholder="https://your-9drive-backend (API address)" size="40" value="${esc(state.nineUrl || "")}"><button class="btn ghost sm" id="nToggle">Show methods</button></div>
    <div id="nBody" class="hide" style="display:none;margin-top:12px">
      <p style="margin:0 0 6px"><b>A. Paste (works everywhere, nothing sensitive typed here)</b> – run in a terminal, then paste the printed JSON below:</p>
      <pre id="nCmd" style="background:var(--bg);padding:10px;border-radius:8px;overflow:auto;font-size:12px;margin:0 0 8px"></pre>
      <textarea id="nPaste" rows="4" style="width:100%;font:12px monospace;border:1px solid var(--line);border-radius:8px;padding:8px;background:var(--panel);color:var(--ink)" placeholder='{"accounts":[...]}'></textarea>
      <div class="row" style="margin:8px 0 14px"><button class="btn sm" id="nImport">Import pasted JSON</button></div>
      <p style="margin:0 0 6px"><b>B. Direct</b> – signs in to your 9Drive from this page. Only works if your 9Drive backend allows this page's origin (<code id="nOrigin"></code>) in its CORS setting (<code>FRONTEND_URL</code>). Your password is sent only to your 9Drive and is not saved.</p>
      <div class="row"><input type="text" id="nEmail" placeholder="9Drive login email"><input type="password" id="nPass" placeholder="password" style="font:inherit;border:1px solid var(--line);border-radius:8px;padding:6px 9px;background:var(--panel);color:var(--ink)"><button class="btn sm" id="nConnect">Connect & import</button></div>
      <div id="nMsg" class="mute" style="margin-top:8px"></div>
    </div></div>
  <div class="card"><h2>Your accounts</h2>
    <p class="sub">Google does not let this page read storage quota or last sign-in itself, so enter them by hand, or import quotas from 9Drive above (see <a href="https://one.google.com/storage" target="_blank" rel="noopener">Google One storage</a> and <i>Security → Your devices</i> in your Google account).
    Then scan the unzipped Takeout <b>folder</b> or the Takeout <b>.zip</b> files directly.</p>
    ${A.length ? `<div style="overflow:auto"><table><thead><tr><th>Account</th><th class="n">Total GB</th><th class="n">Used GB</th><th>Last sign-in</th><th class="n" title="Optional: what you pay Google One per month for this account">Plan cost / mo</th><th class="n">Indexed</th><th></th></tr></thead><tbody>${A.map((a, i) => `<tr id="row-${a.id}">
      <td><span class="avatar" style="--c:${color(i)};display:inline-grid;width:24px;height:24px;font-size:12px;vertical-align:middle">${esc(a.name[0] || "?").toUpperCase()}</span> <b>${esc(a.name)}</b>${a.storageSrc ? `<div class="mute" style="font-size:12px">storage from 9Drive · ${new Date(a.storageSrc.at).toLocaleString()}</div>` : ""}</td>
      <td class="n"><input type="number" min="1" value="${a.totalGB}" data-id="${a.id}" data-k="totalGB" style="width:80px"></td>
      <td class="n"><input type="number" min="0" step="0.1" value="${a.usedGB}" data-id="${a.id}" data-k="usedGB" style="width:80px"></td>
      <td><input type="date" value="${esc(a.lastLogin || "")}" data-id="${a.id}" data-k="lastLogin"></td>
      <td class="n"><input type="number" min="0" step="0.01" value="${a.planCost || ""}" placeholder="0" data-id="${a.id}" data-k="planCost" style="width:80px"></td>
      <td class="n" title="${a.files.length - uniqFiles(a).length ? num(a.files.length - uniqFiles(a).length) + " album copies counted once" : ""}">${num(uniqFiles(a).length)}</td>
      <td class="n" style="white-space:nowrap"><button class="btn sm" data-dir="${a.id}" ${job ? "disabled" : ""}>Scan folder</button> <button class="btn sm ghost" data-zip="${a.id}" ${job ? "disabled" : ""}>Scan .zip files</button> <button class="btn sm danger" data-rm="${a.id}">Remove</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="mute">No accounts yet.</p>'}
  </div>
  <div class="card"><h2>How to get your data</h2><ol style="margin:0;padding-left:18px;color:var(--ink2)">
   <li>Open <a href="https://takeout.google.com" target="_blank" rel="noopener">takeout.google.com</a> while signed in to the account, choose <b>Google Photos</b> only, and export.</li>
   <li>Download the zip(s) when ready. You may keep them zipped or unzip them.</li>
   <li>Click <b>Scan folder</b> (unzipped) or <b>Scan .zip files</b> (select all parts at once) for that account.</li></ol></div>`;
  $("#addAcc").onclick = addAccount; $("#accName").onkeydown = e => { if (e.key === "Enter") addAccount(); };
  $("#oSim").onchange = e => { state.opts.similar = e.target.checked; save(); }; $("#oFace").onchange = e => { state.opts.faces = e.target.checked; save(); }; $("#oTrust").onchange = e => { state.opts.trustMtime = e.target.checked; state.accounts.forEach(applyDateTrust); _dc = null; save(); toast("Dates updated"); }; $("#oThumb").onchange = e => { state.opts.thumbs = e.target.checked; save(); }; $("#oAdd").onchange = e => { state.opts.add = e.target.checked; save(); };
  el.querySelectorAll("input[data-id]").forEach(i => i.onchange = () => { const a = A.find(x => x.id === i.dataset.id); a[i.dataset.k] = i.type === "number" ? Math.max(0, +i.value || 0) : i.value; if (i.dataset.k === "totalGB" || i.dataset.k === "usedGB") delete a.storageSrc; save(); });
  nineWire(); wireJob();
  el.querySelectorAll("[data-dir]").forEach(b => b.onclick = () => { pickFor = b.dataset.dir; $("#pickDir").click(); });
  el.querySelectorAll("[data-zip]").forEach(b => b.onclick = () => { pickFor = b.dataset.zip; $("#pickZip").click(); });
  el.querySelectorAll("[data-rm]").forEach(b => b.onclick = () => { if (confirm("Remove this account and its index?")) { state.accounts = state.accounts.filter(a => a.id !== b.dataset.rm); save(); render(); } });
}
function addAccount() {
  const name = $("#accName").value.trim(); if (!name) return;
  state.accounts.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, totalGB: 15, usedGB: 0, lastLogin: "", files: [], scannedAt: 0 });
  save(); render(); toast("Account added – now set its storage and scan its Takeout.");
}
function jobHtml() {
  if (!job) return "";
  return `<div class="progress"><div class="row" style="justify-content:space-between"><b>${esc(job.title)}</b><span class="row"><button class="btn sm ghost" id="pauseJob">${job.paused ? "Resume" : "Pause"}</button><button class="btn sm ghost" id="cancelJob" title="Stops now and keeps everything processed so far">Stop & keep progress</button></span></div><div id="jobmsg" class="mute">${esc(job.msg)}</div><div class="bar"><i id="jobbar" style="width:${job.pct}%"></i></div><div class="mute" style="font-size:12px;margin-top:6px">You can leave this page – scanning continues in the background. Don't close the tab.</div></div>`;
}
function wireJob() {
  const c = $("#cancelJob"), p = $("#pauseJob"); if (!job) return;
  if (c) c.onclick = () => { job.cancel = true; job.paused = false; jobUpdate("Stopping…", job.pct); };
  if (p) p.onclick = () => { job.paused = !job.paused; p.textContent = job.paused ? "Resume" : "Pause"; jobUpdate(job.paused ? "Paused" : job.msg, job.pct); };
}
function pillUpdate() {
  let p = $("#jobPill"); if (!job) { if (p) p.remove(); return; }
  if (!p) { p = document.createElement("a"); p.id = "jobPill"; p.href = "#"; p.className = "pill warn"; p.dataset.go = "accounts"; $(".top-actions").prepend(p); }
  p.textContent = (job.paused ? "⏸ Paused " : "⏳ Scanning ") + Math.round(job.pct || 0) + "%";
}
function jobUpdate(msg, pct) { if (!job) return; job.msg = msg; job.pct = pct; const m = $("#jobmsg"); if (m) m.textContent = msg; const b = $("#jobbar"); if (b) b.style.width = pct + "%"; pillUpdate(); }
$("#pickDir").onchange = e => { const fs = [...e.target.files]; e.target.value = ""; if (pickFor && fs.length) scan(pickFor, fs.map(f => entryFromFile(f))); };
$("#pickZip").onchange = async e => {
  const fs = [...e.target.files]; e.target.value = ""; if (!pickFor || !fs.length) return;
  const acc = pickFor; job = { title: "Reading zip directories…", msg: "", pct: 0, cancel: false, paused: false }; rAccounts();
  try { let all = []; for (const f of fs) all = all.concat(await readZip(f)); scan(acc, all); } catch (err) { job = null; pillUpdate(); toast("Could not read zip: " + err.message); render(); }
};

/* ============ 9Drive storage import ============ */
const GIB = 2 ** 30, r2 = x => Math.round(x * 100) / 100;
function parseNine(text) {
  const o = JSON.parse(text), arr = Array.isArray(o) ? o : o.accounts;
  if (!Array.isArray(arr)) throw new Error("expected 9Drive JSON with an \"accounts\" list");
  return arr.map(a => { const s = a.storageAccount || a; return { email: a.email || a.name || "", provider: a.provider || "google_drive", total: s.totalBytes ?? null, used: s.usedBytes ?? 0 }; });
}
function applyNine(list) {
  let upd = 0, add = 0, skip = 0, unl = 0;
  for (const x of list) {
    if (x.provider !== "google_drive" || !x.email) { skip++; continue; }
    let a = state.accounts.find(y => y.name.toLowerCase() === x.email.toLowerCase());
    if (!a) { a = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: x.email, totalGB: 15, usedGB: 0, lastLogin: "", files: [], scannedAt: 0 }; state.accounts.push(a); add++; } else upd++;
    if (x.total != null) a.totalGB = r2(Number(x.total) / GIB); else unl++;
    a.usedGB = r2(Number(x.used) / GIB); a.storageSrc = { by: "9drive", at: Date.now() };
  }
  _dc = null; save();
  return { upd, add, skip, unl };
}
const nineMsg = r => `Updated ${r.upd}, added ${r.add}${r.skip ? `, skipped ${r.skip} non-Google entries` : ""}${r.unl ? `, ${r.unl} with unlimited quota kept their total` : ""}.`;
function nineWire() {
  const url = $("#nUrl"), cmd = () => { const u = (url.value.trim().replace(/\/+$/, "")) || "YOUR_9DRIVE_API_URL";
    $("#nCmd").textContent = `TOKEN=$(curl -s -X POST ${u}/auth/login -H 'Content-Type: application/json' \\\n  -d '{"email":"YOU@EXAMPLE.COM","password":"YOUR_PASSWORD"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["accessToken"])')\ncurl -s -H "Authorization: Bearer $TOKEN" ${u}/connected-accounts`; };
  $("#nOrigin").textContent = location.origin; cmd(); url.oninput = cmd; url.onchange = () => { state.nineUrl = url.value.trim(); save(); };
  $("#nToggle").onclick = () => { const b = $("#nBody"); b.style.display = b.style.display === "none" ? "block" : "none"; };
  $("#nImport").onclick = () => { try { const r = applyNine(parseNine($("#nPaste").value)); toast(nineMsg(r)); render(); } catch (e) { $("#nMsg").textContent = "Import failed: " + e.message; } };
  $("#nConnect").onclick = async () => {
    const base = url.value.trim().replace(/\/+$/, ""), msg = $("#nMsg"); if (!base) { msg.textContent = "Enter your 9Drive API address first."; return; }
    state.nineUrl = base; save(); msg.textContent = "Signing in…";
    try {
      const j = async (path, opt) => { const r = await fetch(base + path, opt); if (!r.ok) { let m = r.status; try { m = (await r.json()).message || m; } catch (e) { } throw new Error(m); } return r.json(); };
      const { accessToken } = await j("/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: $("#nEmail").value.trim(), password: $("#nPass").value }) });
      $("#nPass").value = ""; const H = { Authorization: "Bearer " + accessToken };
      msg.textContent = "Refreshing quotas…"; const first = await j("/connected-accounts", { headers: H });
      await Promise.all((first.accounts || []).filter(a => a.provider === "google_drive").map(a => fetch(base + "/connected-accounts/" + a.id + "/sync-quota", { method: "POST", headers: H }).catch(() => { })));
      const r = applyNine(parseNine(JSON.stringify(await j("/connected-accounts", { headers: H })))); toast(nineMsg(r)); render();
    } catch (e) { msg.textContent = e instanceof TypeError ? `The browser could not reach 9Drive (network or CORS). 9Drive only allows the origin in its FRONTEND_URL; ${location.origin} is probably not allowed. Use method A instead.` : "Failed: " + e.message; }
  };
}

/* ============ sources: folder files and zip files ============ */
function entryFromFile(f) {
  const rel = f.webkitRelativePath || f.name;
  return { path: rel, dir: dirOf(rel), name: f.name, size: f.size, mtime: f.lastModified, blob: async () => f };
}
const u64 = (dv, o) => dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 4294967296;
async function readZip(file) {
  const tl = Math.min(file.size, 70000), tail = new DataView(await file.slice(file.size - tl).arrayBuffer());
  let i = tail.byteLength - 22; for (; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) break;
  if (i < 0) throw new Error(file.name + " is not a valid zip");
  let count = tail.getUint16(i + 10, true), cdSize = tail.getUint32(i + 12, true), cdOff = tail.getUint32(i + 16, true);
  if (cdOff === 0xFFFFFFFF || cdSize === 0xFFFFFFFF || count === 0xFFFF) {
    if (i < 20 || tail.getUint32(i - 20, true) !== 0x07064b50) throw new Error("zip64 locator missing in " + file.name);
    const z = new DataView(await file.slice(u64(tail, i - 12), u64(tail, i - 12) + 56).arrayBuffer());
    count = u64(z, 32); cdSize = u64(z, 40); cdOff = u64(z, 48);
  }
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer()), dec = new TextDecoder(), out = [];
  for (let p = 0; p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50;) {
    const method = cd.getUint16(p + 10, true), dt = cd.getUint16(p + 12, true), dd = cd.getUint16(p + 14, true);
    let csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true), off = cd.getUint32(p + 42, true);
    const nl = cd.getUint16(p + 28, true), el = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
    for (let q = p + 46 + nl, end = q + el; q + 4 <= end;) {
      const id = cd.getUint16(q, true), sz = cd.getUint16(q + 2, true);
      if (id === 1) { let r = q + 4; if (usize === 0xFFFFFFFF) { usize = u64(cd, r); r += 8; } if (csize === 0xFFFFFFFF) { csize = u64(cd, r); r += 8; } if (off === 0xFFFFFFFF) off = u64(cd, r); }
      q += 4 + sz;
    }
    p += 46 + nl + el + cl;
    if (name.endsWith("/")) continue;
    const mtime = new Date((dd >> 9) + 1980, ((dd >> 5) & 15) - 1, dd & 31, dt >> 11, (dt >> 5) & 63, (dt & 31) * 2).getTime();
    const o = off, cs = csize;
    out.push({
      path: file.name + "::" + name, dir: dirOf(name), name: baseOf(name), size: usize, mtime,
      blob: async () => {
        const h = new DataView(await file.slice(o, o + 30).arrayBuffer()), st = o + 30 + h.getUint16(26, true) + h.getUint16(28, true), raw = file.slice(st, st + cs);
        if (method === 0) return raw;
        if (method !== 8) throw new Error("unsupported zip method " + method);
        return new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
      }
    });
  }
  return out;
}

/* ============ hashing ============ */
async function bitmapOf(blob, w, h) { return createImageBitmap(blob, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" }); }
/* ============ faces (optional, loaded on demand) ============ */
const FACE_DIR = "vendor/";
let facePromise = null;
function loadFaceApi() {
  return facePromise ||= new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = FACE_DIR + "face-api.js";
    s.onload = async () => { try { const M = FACE_DIR + "models/face/"; await faceapi.nets.tinyFaceDetector.loadFromUri(M); await faceapi.nets.faceLandmark68Net.loadFromUri(M); await faceapi.nets.faceRecognitionNet.loadFromUri(M); res(faceapi); } catch (e) { rej(e); } };
    s.onerror = () => rej(new Error("face models could not be loaded – open the hosted site (or run a local web server) instead of the raw file")); document.head.appendChild(s);
  });
}
const q8 = d => { let s = ""; for (const v of d) s += String.fromCharCode(Math.max(0, Math.min(255, Math.round(v * 200) + 128))); return btoa(s); };
const dq8 = b => { const s = atob(b), o = new Float32Array(s.length); for (let i = 0; i < s.length; i++) o[i] = (s.charCodeAt(i) - 128) / 200; return o; };
async function detectFaces(blob) {
  const fa = await loadFaceApi(), bm = await createImageBitmap(blob, { resizeWidth: 640, resizeQuality: "high" }), c = document.createElement("canvas"); c.width = bm.width; c.height = bm.height; c.getContext("2d").drawImage(bm, 0, 0);
  const rs = await fa.detectAllFaces(c, new fa.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 })).withFaceLandmarks().withFaceDescriptors(), out = [];
  for (const r of rs.slice(0, 6)) {
    const b = r.detection.box, t = document.createElement("canvas"); t.width = t.height = 48;
    const m = Math.max(b.width, b.height) * 1.3, cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    t.getContext("2d").drawImage(c, cx - m / 2, cy - m / 2, m, m, 0, 0, 48, 48);
    out.push({ d: q8(r.descriptor), th: t.toDataURL("image/jpeg", 0.6) });
  }
  bm.close(); return out;
}

/* ============ scanning ============ */
const yearOf = (t, src) => (src === "mtime" && !state.opts.trustMtime) ? 0 : new Date(t).getFullYear();
function applyDateTrust(a) { for (const f of a.files) { const y = yearOf(f.t, f.src); if (f.y !== y) f.y = y; } }
function dateFromName(n) {
  const m = n.match(/(?:^|[^0-9])((?:19|20)\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:[^0-9]|$)/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null;
}
function occasionOf(dir) {
  const parts = dir.split("/"), gi = parts.findIndex(p => /^google (photos|foto)/i.test(p)), rest = gi >= 0 ? parts.slice(gi + 1) : parts.slice(-1), alb = rest[rest.length - 1];
  if (!alb || /^photos from \d{4}$/i.test(alb) || /^(archive|trash|bin|untitled)$/i.test(alb)) return "";
  return alb;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function makePool() { // background threads for hashing / decoding; null => fall back to the main thread
  if (!window.Worker || location.protocol === "file:") return null;
  const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)), ws = [];
  try {
    for (let i = 0; i < n; i++) {
      const w = new Worker("js/scanworker.js"); w.pend = new Map();
      w.onmessage = e => { const m = e.data; if (m.ping) { w.ok = true; return; } const p = w.pend.get(m.id); if (p) { w.pend.delete(m.id); m.err ? p.rej(new Error(m.err)) : p.res(m.r); } };
      w.onerror = () => { w.dead = true; for (const p of w.pend.values()) p.rej(new Error("worker failed")); w.pend.clear(); };
      ws.push(w); w.postMessage({ ping: 1 });
    }
    for (let t = 0; t < 30 && !ws.every(w => w.ok); t++) await sleep(50);
    if (!ws.every(w => w.ok)) { ws.forEach(w => w.terminate()); return null; }
  } catch (e) { ws.forEach(w => w.terminate()); return null; }
  let id = 0, rr = 0;
  return { n, run(blob, img, thumb) { const w = ws[rr++ % n]; if (w.dead) return processBlob(blob, img, thumb); return new Promise((res, rej) => { const k = ++id; w.pend.set(k, { res, rej }); w.postMessage({ id: k, blob, img, thumb }); }).catch(() => processBlob(blob, img, thumb)); }, close() { ws.forEach(w => w.terminate()); } };
}
async function videoThumb(blob) { // one frame from the video, main thread only (workers have no <video>)
  if (blob.size > 400e6) return "";
  const url = URL.createObjectURL(blob), v = document.createElement("video"); v.muted = true; v.preload = "metadata"; v.src = url;
  try {
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; setTimeout(rej, 6000); });
    if (isFinite(v.duration) && v.duration > 1) { v.currentTime = Math.min(1, v.duration / 3); await new Promise(r => { v.onseeked = r; setTimeout(r, 3000); }); }
    const w = 96, h = Math.max(1, Math.round(w * (v.videoHeight || 54) / (v.videoWidth || 96))), c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").drawImage(v, 0, 0, w, h); return c.toDataURL("image/jpeg", .7);
  } catch (e) { return ""; } finally { URL.revokeObjectURL(url); v.removeAttribute("src"); v.load(); }
}
function reusable(pv, e) { // can an earlier index record stand in for re-reading the file?
  if (!pv || !pv.m || pv.m !== e.mtime || (e.size && pv.s !== e.size) || pv.h.startsWith("err-")) return false;
  const img = DECODABLE.test(e.name) && pv.s < 40e6;
  if (pv.k === "v" && state.opts.thumbs && !pv.vt) return false;
  if (img && (pv.bl === undefined || (state.opts.similar && !pv.ph) || (state.opts.thumbs && !pv.th))) return false;
  if (img && state.opts.faces && !pv.fs) return false;
  return true;
}
async function scan(accId, entries) {
  const acc = state.accounts.find(a => a.id === accId); if (!acc) return;
  job = { title: "Scanning " + acc.name, msg: "Preparing…", pct: 0, cancel: false, paused: false, accId }; if (view === "accounts") rAccounts(); pillUpdate();
  const ts = new Map(), jsons = entries.filter(e => /\.json$/i.test(e.name) && e.size < 2e6), media = entries.filter(e => MEDIA.test(e.name));
  const prev = new Map(acc.files.map(f => [f.p, f])), out = []; let pool = null;
  try {
    for (let i = 0; i < jsons.length; i++) {
      if (job.cancel) break; if (i % 100 === 0) { jobUpdate(`Reading metadata ${num(i)}/${num(jsons.length)}…`, 0); await sleep(0); }
      try { const o = JSON.parse(await (await jsons[i].blob()).text()), t = o.photoTakenTime && +o.photoTakenTime.timestamp; if (t && o.title) ts.set(jsons[i].dir + "/" + o.title, t * 1000); } catch (e) { }
    }
    let next = 0, done = 0, reused = 0, faceErr = false; const useFaces = state.opts.faces;
    if (useFaces && !job.cancel) { jobUpdate("Loading face models…", 0); try { await loadFaceApi(); } catch (e) { faceErr = true; toast("Faces skipped: " + e.message); } }
    pool = job.cancel ? null : await makePool(); job.threads = pool ? pool.n : 0;
    const run = async () => {
      while (next < media.length && !job.cancel) {
        while (job.paused && !job.cancel) await sleep(200);
        if (job.cancel) break;
        const e = media[next++], k1 = e.dir + "/" + e.name, k2 = e.dir + "/" + e.name.replace(/-edited(?=\.[^.]+$)/i, "");
        let t = ts.get(k1) ?? ts.get(k2), src = t ? "meta" : ""; if (!t) { t = dateFromName(e.name); src = t ? "name" : ""; } if (!t) { t = e.mtime; src = "mtime"; }
        const base = { t, y: yearOf(t, src), o: occasionOf(e.dir), src, m: e.mtime, p: e.path };
        try {
          const pv = prev.get(e.path);
          if (reusable(pv, e)) { out.push({ ...pv, ...base }); reused++; }
          else {
            const blob = await e.blob(), img = DECODABLE.test(e.name) && blob.size < 40e6, r = await (pool ? pool.run(blob, img, state.opts.thumbs) : processBlob(blob, img, state.opts.thumbs));
            const f = { n: e.name, s: e.size || blob.size, ...base, h: r.h, ph: state.opts.similar && r.ph ? r.ph : "", k: VIDEO.test(e.name) ? "v" : "p" };
            if (r.th) f.th = r.th; if (r.bl != null) f.bl = r.bl;
            if (f.k === "v" && state.opts.thumbs) { f.vt = 1; const th = await videoThumb(blob); if (th) f.th = th; }
            if (useFaces && !faceErr && img) try { const fc = await detectFaces(blob); f.fs = 1; if (fc.length) f.f = fc; } catch (x) { faceErr = true; toast("Face detection failed: " + x.message); }
            out.push(f);
          }
        } catch (x) { out.push({ n: e.name, s: e.size || 0, ...base, t: e.mtime, y: yearOf(e.mtime, "mtime"), h: "err-" + e.path, ph: "", k: VIDEO.test(e.name) ? "v" : "p", src: "mtime" }); }
        done++; if (done % 10 === 0 || done === media.length) { jobUpdate(`${num(done)} / ${num(media.length)} files · ${num(reused)} unchanged (skipped)${job.threads ? " · " + job.threads + " background threads" : ""}`, done / media.length * 100); await sleep(0); }
      }
    };
    await Promise.all(Array.from({ length: (pool ? pool.n : 0) + 2 }, run));
    const stopped = job.cancel, seen = new Set(out.map(f => f.p));
    let finalFiles = out;
    if (state.opts.add || stopped) finalFiles = out.concat(acc.files.filter(f => !seen.has(f.p)));      // keep what was not reached
    if (!state.opts.add && !stopped && acc.files.length) { const pv = new Set(acc.files.map(f => f.h)), nw = new Set(out.map(f => f.h)); let added = 0, removed = 0; nw.forEach(h => { if (!pv.has(h)) added++; }); pv.forEach(h => { if (!nw.has(h)) removed++; }); acc.lastDiff = { added, removed, at: Date.now() }; }
    acc.files = finalFiles;
    if (!acc.usedGB) acc.usedGB = +(acc.files.reduce((s, f) => s + f.s, 0) / 1e9).toFixed(1);
    acc.scannedAt = Date.now(); if (!stopped) acc.analysis = 2; job = null; _dc = null; pillUpdate();
    await saveNow().catch(e => toast("Index too large to save: " + e));
    toast(stopped ? `Stopped – kept ${num(out.length)} processed files. Scan the same folder again to continue; unchanged files are skipped.` : `Indexed ${num(out.length)} files for ${acc.name} (${num(reused)} unchanged files skipped)`);
  } catch (e) { job = null; pillUpdate(); toast("Scan failed: " + e.message); }
  if (pool) pool.close();
  render();
}

/* ============ Year × Occasion ============ */
let sel = null;
function rTimeline() {
  const el = $("#view"), A = state.accounts.filter(a => a.files.length);
  if (!A.length) { el.innerHTML = emptyState("Scan an account to see which years and occasions it holds."); return; }
  const years = [...new Set(A.flatMap(a => a.files.map(f => f.y)))].sort((a, b) => (b || -1) - (a || -1));
  let h = `<div id="heatBox"></div><div class="card"><h2>Photos per year per account</h2><p class="sub">Click a count to see that account's occasions for the year.</p><div style="overflow:auto"><table><thead><tr><th>Year</th>${A.map(a => `<th class="n" style="white-space:nowrap">${esc(a.name.split("@")[0])}</th>`).join("")}<th>Top occasions</th></tr></thead><tbody>`;
  for (const y of years) {
    const occ = new Map(); for (const a of A) for (const f of a.files) if (f.y === y && f.o) { const e = occ.get(f.o) || {}; e[a.id] = (e[a.id] || 0) + 1; occ.set(f.o, e); }
    h += `<tr><td><b>${y || "Undated"}</b></td>${A.map(a => { const c = uniqFiles(a).filter(f => f.y === y).length; return `<td class="n" ${c ? `data-y="${y}" data-a="${a.id}" style="cursor:pointer"` : ""}>${c ? num(c) : '<span class="mute">–</span>'}</td>`; }).join("")}<td style="min-width:340px">${(() => { const so = [...occ].sort((a, b) => Object.values(b[1]).reduce((s, x) => s + x, 0) - Object.values(a[1]).reduce((s, x) => s + x, 0)); return so.slice(0, 6).map(([o, e]) => `<span class="tag" title="${esc(A.filter(a => e[a.id]).map(a => a.name + ": " + e[a.id]).join("\n"))}">${esc(o)}</span>`).join("") + (so.length > 6 ? `<span class="mute"> +${so.length - 6} more</span>` : "") || '<span class="mute">no albums</span>'; })()}</td></tr>`;
  }
  h += `</tbody></table></div></div>`;
  if (sel) { const a = A.find(x => x.id === sel.a); if (a) { const o = new Map(); a.files.filter(f => f.y === sel.y).forEach(f => o.set(f.o || "(no album)", (o.get(f.o || "(no album)") || 0) + 1)); h += `<div class="card"><h2>${sel.y || "Undated files"} in ${esc(a.name)}</h2><table><tbody>${[...o].sort((x, y) => y[1] - x[1]).map(([n, c]) => `<tr><td>${esc(n)}</td><td class="n">${num(c)}</td></tr>`).join("")}</tbody></table></div>`; } }
  el.innerHTML = h + `<p class="mute">Dates come from Takeout's JSON sidecars (date taken), else the file name. Files with neither are "Undated" (their modified time is not trusted) – ${goLink("accounts", "oTrustL", "trust file modified dates")} if your Takeout preserved them.</p>`;
  el.querySelectorAll("td[data-y]").forEach(td => td.onclick = () => { sel = { y: +td.dataset.y, a: td.dataset.a }; rTimeline(); });
  drawHeat();
}

/* ============ Duplicates ============ */
let dupMode = "exact", dupLimit = 40, dupAcc = "", dupHide = false;
function rDuplicates() {
  const el = $("#view");
  if (!state.accounts.some(a => a.files.length)) { el.innerHTML = emptyState("Scan at least two accounts to find duplicates."); return; }
  const d = derived(), sm = state.opts.similar ? similarGroups() : null, src = dupMode === "exact" ? d.groups : (sm ? sm.groups : []);
  const mine = g => g.slice(1).filter(e => !dupAcc || e.acc.id === dupAcc);
  let tot = 0, dn = 0, tb = 0, db = 0;
  src.forEach(g => mine(g).forEach(e => { tot++; tb += e.f.s; if (isDone(e.acc, e.f)) { dn++; db += e.f.s; } }));
  const shown = src.filter(g => mine(g).length && (!dupHide || mine(g).some(e => !isDone(e.acc, e.f))));
  let h = `<div class="seg"><button data-m="exact" class="${dupMode === "exact" ? "on" : ""}">Exact copies (${num(d.groups.length)})</button><button data-m="similar" class="${dupMode === "similar" ? "on" : ""}">Similar photos${sm ? " (" + num(sm.groups.length) + ")" : ""}</button></div>`;
  const row = (e, keep) => { const dn_ = !keep && isDone(e.acc, e.f); return `<tr class="${dn_ ? "doneRow" : ""}"><td style="width:34px">${keep ? "" : doneBox(e.acc, e.f)}</td><td style="width:56px">${thumbImg(e.f)}</td><td style="width:60px">${keep ? '<span class="keep">KEEP</span>' : '<span class="mute">extra</span>'}</td><td>${esc(e.acc.name)}</td><td>${e.f.o ? esc(e.f.o) : '<span class="mute">no album</span>'}</td><td>${fmtDay(e.f.t)}</td><td class="n">${fmtBytes(e.f.s)}</td><td class="mute">${esc(e.f.n)}</td><td><a href="${gpSearch(e.acc, e.f)}" target="_blank" rel="noopener" title="Search this file name in Google Photos">find</a></td></tr>`; };
  if (dupMode === "similar" && !sm) h += '<div class="card empty">Similar-photo matching is off or has not been computed. ${goLink("accounts", "oSimL", "Turn on “Find visually similar photos”")}, then rescan an account.</div>';
  else {
    h += `<div class="card"><p style="margin:0 0 10px">${dupMode === "exact" ? `<b>${num(d.groups.length)}</b> groups · <b>${num(d.cross)}</b> span several accounts · reclaimable <b>${fmtBytes(d.wasted)}</b>` : `<b>${num(sm.groups.length)}</b> groups of look-alikes (resized, re-compressed or lightly edited) · potential saving <b>${fmtBytes(sm.wasted)}</b>. The largest file is the suggested keeper – review before deleting. Videos and HEIC photos are not compared.`}</p>
      <div class="row"><select id="dA">${accOptions(dupAcc, true)}</select><label><input type="checkbox" id="dH" ${dupHide ? "checked" : ""}> Hide finished groups</label><span class="pill ${dn === tot && tot ? "ok" : "mute"}">${num(dn)} of ${num(tot)} extras removed · ${fmtBytes(db)} of ${fmtBytes(tb)}</span></div>
      <p class="mute" style="margin:8px 0 0">Open each <b>find</b> link while signed in to that account, delete the file in Google Photos, then tick the box so you can pick up later where you stopped.</p></div>` +
      shown.slice(0, dupLimit).map(g => `<div class="grp"><div class="grp-h"><b>${esc(g[0].f.n)}</b><span class="mute">${g.length} ${dupMode === "exact" ? "copies · " + fmtBytes(g[0].f.s) + " each" : "look-alikes"}</span></div><table><tbody>${g.map((e, i) => row(e, !i)).join("")}</tbody></table></div>`).join("") +
      (shown.length > dupLimit ? '<button class="btn ghost" id="more">Show more</button>' : "");
  }
  el.innerHTML = h;
  el.querySelectorAll(".seg button").forEach(b => b.onclick = () => { dupMode = b.dataset.m; dupLimit = 40; rDuplicates(); });
  const a_ = $("#dA"); if (a_) { a_.onchange = () => { dupAcc = a_.value; dupLimit = 40; rDuplicates(); }; $("#dH").onchange = e => { dupHide = e.target.checked; rDuplicates(); }; }
  const m = $("#more"); if (m) m.onclick = () => { dupLimit += 100; rDuplicates(); };
  wireDone(el, rDuplicates);
}

/* ============ People ============ */
let _pc = null, personSel = null;
function peopleData() {
  const key = sig() + "|faces"; let cl;
  if (_pc && _pc.key === key) cl = _pc.cl;
  else {
    const faces = []; state.accounts.forEach(a => uniqFiles(a).forEach(f => (f.f || []).forEach((x, i) => faces.push({ a, f, i, key: f.h + "#" + i, v: x }))));
    cl = []; for (const x of faces) { x.d = dq8(x.v.d); let best = null, bd = 0.5; for (const c of cl) { const r = c[0].d; let t = 0; for (let k = 0; k < 128; k++) { const u = r[k] - x.d[k]; t += u * u; } t = Math.sqrt(t); if (t < bd) { bd = t; best = c; } } best ? best.push(x) : cl.push([x]); }
    _pc = { key, cl };
  }
  const byName = new Map(), people = [];
  for (const c of cl) { const nm = c.map(x => state.people[x.key]).find(Boolean) || ""; if (nm) { const p = byName.get(nm.toLowerCase()); if (p) { p.faces = p.faces.concat(c); p.keys.push(c[0].key); continue; } const np = { id: c[0].key, name: nm, faces: c.slice(), keys: [c[0].key] }; byName.set(nm.toLowerCase(), np); people.push(np); } else people.push({ id: c[0].key, name: "", faces: c.slice(), keys: [c[0].key] }); }
  people.sort((a, b) => b.faces.length - a.faces.length); return { people, total: cl.reduce((s, c) => s + c.length, 0), clusters: cl.length };
}
function rPeople() {
  const el = $("#view"); const D = peopleData();
  if (!D.total) { el.innerHTML = `<div class="card empty"><h3>No faces indexed yet</h3><p>${goLink("accounts", "oFaceL", "Turn on “Detect faces”")} in the scan options, then rescan an account. Face recognition runs on your device using models bundled with the site, so it needs the hosted site (or a local web server) rather than the raw file.<br><br>Accuracy depends on photo quality, and scanning is slower with faces on.</p></div>`; return; }
  const p = personSel && D.people.find(x => x.id === personSel);
  if (p) { rPerson(p); return; }
  el.innerHTML = `<div class="card"><h2>${num(D.people.length)} people from ${num(D.total)} faces</h2><p class="sub">Click a person to see their timeline. Name a person to label them – give two groups the same name to merge them (the same person at different ages is often split).</p>
   <div class="people">${D.people.slice(0, 80).map(p => { const ys = p.faces.map(x => x.f.y).filter(Boolean); if (!ys.length) ys.push(0); return `<div class="person" data-id="${esc(p.id)}" style="cursor:pointer"><img src="${p.faces[0].v.th}" alt=""><input type="text" placeholder="Name…" value="${esc(p.name)}" data-keys="${esc(p.keys.join("\n"))}"><div class="mute" style="font-size:12px;margin-top:4px">${num(p.faces.length)} photos · ${Math.min(...ys)}–${Math.max(...ys)}</div></div>`; }).join("")}</div></div>`;
  el.querySelectorAll(".person").forEach(c => c.onclick = e => { if (e.target.tagName === "INPUT") return; personSel = c.dataset.id; rPeople(); scrollTo(0, 0); });
  el.querySelectorAll("input[data-keys]").forEach(i => { i.onclick = e => e.stopPropagation(); i.onchange = () => { i.dataset.keys.split("\n").forEach(k => { state.people[k] = i.value.trim(); }); save(); rPeople(); }; });
}
function rPerson(p) {
  const el = $("#view"), ys = {}, al = {}, ac = {}, rep_ = {}; p.faces.forEach(x => { if (x.f.y) ys[x.f.y] = (ys[x.f.y] || 0) + 1; if (x.f.o) al[x.f.o] = (al[x.f.o] || 0) + 1; ac[x.a.name] = (ac[x.a.name] || 0) + 1; if (!rep_[x.f.y]) rep_[x.f.y] = x; });
  const years = Object.keys(ys).map(Number).sort((a, b) => a - b), all = []; if (!years.length) years.push(new Date().getFullYear()); for (let y = years[0]; y <= years[years.length - 1]; y++) all.push(y);
  const mx = Math.max(1, ...Object.values(ys)), files = new Map(); p.faces.forEach(x => files.set(x.a.id + x.f.h, x)); const list = [...files.values()].sort((a, b) => a.f.t - b.f.t);
  el.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="btn ghost" id="pBack">← All people</button></div>
  <div class="card"><div class="row" style="gap:18px"><img src="${p.faces[0].v.th}" style="width:88px;height:88px;border-radius:50%;object-fit:cover" alt=""><div><h2 style="font-size:20px">${esc(p.name || "Unnamed person")}</h2><div class="mute">${num(files.size)} photos · first seen <b>${years[0]}</b> · last seen <b>${years[years.length - 1]}</b> · ${Object.keys(ac).length} account${Object.keys(ac).length > 1 ? "s" : ""}</div>
    <div class="row" style="margin-top:8px"><input type="text" id="pName" placeholder="Name this person…" value="${esc(p.name)}"><button class="btn sm" id="pSave">Save name</button></div></div></div></div>
  <div class="card"><h2>Through the years</h2><p class="sub">One face per year, and how many photos each year</p>
    <div class="bars">${all.map(y => `<div class="barc"><span>${ys[y] || ""}</span><div class="bar" style="height:${ys[y] ? Math.max(4, ys[y] / mx * 100) : 0}px"></div>${rep_[y] ? `<img src="${rep_[y].v.th}" alt="">` : '<div class="noface"></div>'}<i>${y}</i></div>`).join("")}</div></div>
  <div class="card"><h2>Occasions & accounts</h2><div>${Object.entries(al).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([o, n]) => `<span class="tag">${esc(o)} (${n})</span>`).join("") || '<span class="mute">no albums</span>'}</div><div style="margin-top:10px">${Object.entries(ac).map(([a, n]) => `<span class="pill mute" style="margin-right:6px">${esc(a)}: ${num(n)}</span>`).join("")}</div></div>
  <div class="card"><h2>Photos (oldest first)</h2><div style="overflow:auto"><table><thead><tr><th>Date</th><th>File</th><th>Album</th><th>Account</th><th></th></tr></thead><tbody>${list.slice(0, 150).map(x => `<tr><td>${fmtDay(x.f.t)}</td><td>${esc(x.f.n)}</td><td>${x.f.o ? esc(x.f.o) : '<span class="mute">–</span>'}</td><td>${esc(x.a.name)}</td><td><a href="${gpSearch(x.a, x.f)}" target="_blank" rel="noopener">find</a></td></tr>`).join("")}</tbody></table></div>${list.length > 150 ? `<p class="mute">Showing the first 150 of ${num(list.length)}.</p>` : ""}</div>`;
  $("#pBack").onclick = () => { personSel = null; rPeople(); };
  $("#pSave").onclick = () => { p.keys.forEach(k => state.people[k] = $("#pName").value.trim()); save(); rPerson({ ...p, name: $("#pName").value.trim() }); toast("Saved"); };
}

/* ============ Consolidate ============ */
let conTarget = "", conSimilar = false;
function consolidationPlan(target) {
  const d = derived(), keep = new Map(); // exact hash -> keeper
  for (const [h, g] of d.exact) keep.set(h, g[0]);
  for (const a of state.accounts) for (const f of a.files) if (f.h.startsWith("err-")) keep.set(f.h, { acc: a, f });
  let items = [...keep.values()];
  if (conSimilar && state.opts.similar) { const drop = new Set(); for (const g of similarGroups().groups) for (const e of g.slice(1)) drop.add(e.f.h); items = items.filter(e => !drop.has(e.f.h)); }
  const inTarget = new Set(state.accounts.find(a => a.id === target)?.files.map(f => f.h) || []);
  const move = items.filter(e => !inTarget.has(e.f.h)), used = new Set(), plan = [];
  for (const e of move.sort((a, b) => a.f.t - b.f.t)) {
    const clean = s => String(s).replace(/[\\/:*?"<>|]/g, "_").trim(), dir = `${e.f.y || "Undated"}/${clean(e.f.o || "Unsorted")}`; let name = e.f.n, n = 1;
    while (used.has(dir + "/" + name)) { const dot = e.f.n.lastIndexOf("."); name = dot > 0 ? e.f.n.slice(0, dot) + "_" + (++n) + e.f.n.slice(dot) : e.f.n + "_" + (++n); }
    used.add(dir + "/" + name); plan.push({ account: e.acc.name, src: e.f.p, dest: dir + "/" + name, bytes: e.f.s, year: e.f.y, occasion: e.f.o });
  }
  return { items, plan, keepBytes: items.reduce((s, e) => s + e.f.s, 0), moveBytes: plan.reduce((s, p) => s + p.bytes, 0) };
}
function rConsolidate() {
  const el = $("#view"), A = state.accounts.filter(a => a.files.length);
  if (A.length < 1) { el.innerHTML = emptyState("Scan your accounts first, then plan how to merge them."); return; }
  if (!A.some(a => a.id === conTarget)) conTarget = A[0].id;
  const tgt = A.find(a => a.id === conTarget), r = consolidationPlan(conTarget), free = Math.max(0, tgt.totalGB - tgt.usedGB) * 1e9, fits = r.moveBytes <= free;
  const dupBytes = A.reduce((s, a) => s + accStats(a).bytes, 0) - r.keepBytes;
  el.innerHTML = `<div class="card"><h2>Merge everything into one account</h2><p class="sub">Pick the account that will become your main library. Photo Hub works out what is missing there, and prepares a de-duplicated, year/occasion-organised folder tree to copy and upload.</p>
   <div class="row"><label>Target account <select id="ct">${A.map(a => `<option value="${a.id}" ${a.id === conTarget ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
   <label><input type="checkbox" id="cs" ${conSimilar ? "checked" : ""} ${state.opts.similar ? "" : "disabled"}> Also drop visually similar photos (keeps largest)</label></div></div>
   <div class="grid kpis"><div class="kpi"><div class="l">Unique library</div><div class="v">${fmtBytes(r.keepBytes)}</div><div class="d">${num(r.items.length)} files after removing ${fmtBytes(dupBytes)} of duplicates</div></div>
   <div class="kpi"><div class="l">To bring into ${esc(tgt.name)}</div><div class="v">${fmtBytes(r.moveBytes)}</div><div class="d">${num(r.plan.length)} files not already there</div></div>
   <div class="kpi"><div class="l">Free in target</div><div class="v">${(free / 1e9).toFixed(1)} GB</div><div class="d"><span class="pill ${fits ? "ok" : "bad"}">${fits ? "Fits" : "Short by " + fmtBytes(r.moveBytes - free)}</span></div></div></div>
   ${fits ? "" : `<div class="alert warn"><span>The target does not have enough free space. Buy more Google One storage, delete duplicates from the target first, or choose a bigger account.</span></div>`}
   <div class="card"><h2>Generate files</h2><p class="sub">The script copies the files from your Takeout folders/zips into <code>Consolidated/Year/Occasion/</code> on your computer (it never touches Google). Then upload that folder to the target account with Google Photos.</p>
   <div class="row"><button class="btn" id="gScript">Download copy script (Python)</button><button class="btn ghost" id="gPlan">Download plan (CSV)</button><button class="btn ghost" id="gDel">Download "safe to delete" list (CSV)</button></div></div>`;
  $("#ct").onchange = e => { conTarget = e.target.value; rConsolidate(); }; $("#cs").onchange = e => { conSimilar = e.target.checked; rConsolidate(); };
  $("#gPlan").onclick = () => dl("consolidation-plan.csv", csv([["from_account", "source_path", "destination", "bytes", "year", "occasion"], ...r.plan.map(p => [p.account, p.src, p.dest, p.bytes, p.year, p.occasion])]));
  $("#gDel").onclick = () => dl("safe-to-delete.csv", csv([["account", "album", "file", "bytes", "reason", "kept_in_account"], ...derived().groups.flatMap(g => g.slice(1).map(e => [e.acc.name, e.f.o, e.f.n, e.f.s, "exact copy", g[0].acc.name]))]));
  $("#gScript").onclick = () => dl("consolidate.py", pyScript(r.plan), "text/x-python");
}
function pyScript(plan) {
  const accs = [...new Set(plan.map(p => p.account))];
  return `#!/usr/bin/env python3
"""Generated by Photo Hub. Copies de-duplicated photos into Consolidated/<Year>/<Occasion>/.
Edit ROOTS: for each account, the folder that CONTAINS the Takeout folder (or the .zip files) you scanned."""
import json, os, shutil, sys, zipfile
ROOTS = {
${accs.map(a => `    ${JSON.stringify(a)}: r"EDIT/THIS/FOLDER",  # ${a.replace(/[^\w@.\- ]/g, "")}`).join("\n")}
}
OUT = "Consolidated"
PLAN = json.loads(r'''${JSON.stringify(plan.map(p => [p.account, p.src, p.dest])).replace(/'''/g, "")}''')
zips = {}
ok = bad = 0
for acc, src, dest in PLAN:
    root = ROOTS.get(acc)
    if not root or not os.path.isdir(root):
        print("Set ROOTS for", acc); sys.exit(1)
    out = os.path.join(OUT, *dest.split("/")); os.makedirs(os.path.dirname(out), exist_ok=True)
    try:
        if "::" in src:
            z, inner = src.split("::", 1)
            zf = zips.get((acc, z)) or zips.setdefault((acc, z), zipfile.ZipFile(os.path.join(root, z)))
            with zf.open(inner) as a, open(out, "wb") as b: shutil.copyfileobj(a, b)
        else:
            shutil.copy2(os.path.join(root, *src.split("/")), out)
        ok += 1
    except Exception as e:
        bad += 1; print("FAILED", src, e)
print("Copied", ok, "files;", bad, "failed. Upload the '" + OUT + "' folder to your main Google account.")
`;
}

/* ============ Export & reset ============ */
const csv = rows => rows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
function dl(name, text, type = "text/csv") { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
function rData() {
  const el = $("#view"), n = state.accounts.reduce((s, a) => s + a.files.length, 0);
  el.innerHTML = storageCard() + `<div class="card"><h2>Your data</h2><p class="sub">${num(n)} files indexed across ${state.accounts.length} accounts. The index (names, dates, sizes, hashes) lives in this browser only – photos are never copied.</p>
   <div class="row" style="margin-bottom:12px"><button class="btn" id="bSave">Save backup to a file…</button><button class="btn ghost" id="bAgain">Re-save to the same file</button><span class="mute">${state.lastBackup ? "Last backup " + new Date(state.lastBackup).toLocaleString() : "No backup yet"} · tip: choose a folder synced by Google Drive/Dropbox</span></div>
   <div class="row"><button class="btn ghost" id="eIdx">Index (CSV)</button><button class="btn ghost" id="eDup">Duplicates (CSV)</button><button class="btn ghost" id="eJson">Full backup (JSON)</button><label class="btn ghost">Restore backup<input type="file" id="iJson" accept=".json" hidden></label></div></div>
   <div class="card"><h2>Reminders (calendar file)</h2><p class="sub">Download a calendar file and import it into Google Calendar, Apple Calendar or Outlook: a repeating "sign in to keep this account active" reminder per account, a twice-yearly rescan and backup reminder, and your yearly routine.</p><button class="btn ghost" id="eIcs">Download reminders (.ics)</button></div>
   <div class="card"><h2>Danger zone</h2><p class="sub">Removes every account and index from this browser.</p><button class="btn danger" id="eReset">Delete all saved data</button></div>`;
  $("#eIdx").onclick = () => dl("photo-index.csv", csv([["account", "file", "path", "type", "bytes", "taken", "year", "occasion", "hash", "similar_hash", "date_source"], ...state.accounts.flatMap(a => a.files.map(f => [a.name, f.n, f.p, f.k === "v" ? "video" : "photo", f.s, new Date(f.t).toISOString(), f.y, f.o, f.h, f.ph, f.src]))]));
  $("#eDup").onclick = () => dl("duplicates.csv", csv([["group", "action", "account", "album", "file", "bytes"], ...derived().groups.flatMap((g, i) => g.map((e, j) => [i + 1, j ? "extra" : "keep", e.acc.name, e.f.o, e.f.n, e.f.s]))]));
  $("#eJson").onclick = () => { dl("photohub-backup.json", JSON.stringify(state), "application/json"); markBackup(); };
  $("#bSave").onclick = () => saveBackupFile(false).then(rData); $("#bAgain").onclick = () => saveBackupFile(true).then(rData);
  $("#iJson").onchange = async e => { try { const o = JSON.parse(await e.target.files[0].text()); if (!Array.isArray(o.accounts)) throw new Error("not a Photo Hub backup"); state = Object.assign(state, o); _dc = null; await saveNow(); toast("Backup restored"); render(); } catch (x) { toast("Restore failed: " + x.message); } };
  $("#eIcs").onclick = downloadReminders; fillStorage();
  $("#eReset").onclick = async () => { if (confirm("Delete all accounts and indexes from this browser?")) { state = { accounts: [], people: {}, opts: state.opts, done: {}, routine: {} }; _dc = null; await saveNow(); render(); } };
}

document.addEventListener("click", e => { if (e.target.id === "guideOff") { state.guideOff = true; save(); render(); } });
function storageCard() {
  return `<div class="card"><h2>Browser storage</h2><p class="sub" id="stoInfo">Checking…</p></div>`;
}
function fillStorage() {
  const el = $("#stoInfo"); if (!el) return;
  const mb = b => (b / 1048576).toFixed(1) + " MB";
  if (!navigator.storage || !navigator.storage.estimate) { el.textContent = "Storage details are not available in this browser."; return; }
  Promise.all([navigator.storage.estimate(), navigator.storage.persisted ? navigator.storage.persisted() : false]).then(([e, p]) => {
    el.innerHTML = `Using ${mb(e.usage || 0)} of about ${mb(e.quota || 0)} available. ${p ? "<b>Protected:</b> the browser will not clear this index automatically." : "Not marked as persistent – the browser may clear it if the device runs low on space. Use “Save backup to a file” to be safe."}`;
  });
}
init();
