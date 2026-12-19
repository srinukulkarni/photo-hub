"use strict";
/* Photo Hub – extra views: Search, Cleanup, Year plan, coverage heat-map, routine, backup-to-file.
   Loaded before app.js; everything here is called after app.js has initialised. */

/* ---------- shared helpers ---------- */
const thumbImg = f => f.th ? `<img class="th" src="${f.th}" alt="" loading="lazy">` : `<span class="th ph">${f.k === "v" ? "🎞" : "🖼"}</span>`;
const gpSearch = (acc, f) => `https://photos.google.com/search/${encodeURIComponent(f.n)}?authuser=${encodeURIComponent(acc.name)}`;
const doneKey = (a, f) => a.id + "|" + f.h + "|" + f.p;
const isDone = (a, f) => !!(state.done && state.done[doneKey(a, f)]);
const doneBox = (a, f) => `<input type="checkbox" data-done="${esc(doneKey(a, f))}" ${isDone(a, f) ? "checked" : ""} title="Tick once you've deleted this in Google Photos">`;
function wireDone(root, rerender) {
  root.querySelectorAll("input[data-done]").forEach(i => i.onchange = () => {
    state.done ||= {}; if (i.checked) state.done[i.dataset.done] = 1; else delete state.done[i.dataset.done]; save();
    const y = scrollY; rerender(); scrollTo(0, y);
  });
}
const cleanName = s => String(s).replace(/[\\/:*?"<>|]/g, "_").trim() || "_";
const accOptions = (sel, all) => (all ? `<option value="">All accounts</option>` : "") + state.accounts.map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(a.name)}</option>`).join("");

/* ---------- Search ---------- */
let sq = { q: "", acc: "", year: "", type: "", lim: 100 };
function rSearch() {
  const el = $("#view"), A = state.accounts;
  if (!A.some(a => a.files.length)) { el.innerHTML = emptyState("Scan an account to search across all your photos."); return; }
  const years = [...new Set(A.flatMap(a => a.files.map(f => f.y)))].sort((a, b) => (b || -1) - (a || -1));
  el.innerHTML = `<div class="card"><div class="row">
    <input type="text" id="sQ" placeholder="Search file name or album – e.g. Diwali, goa, IMG_2034" size="46" value="${esc(sq.q)}">
    <select id="sA">${accOptions(sq.acc, true)}</select>
    <select id="sY"><option value="">All years</option>${years.map(y => `<option value="${y}" ${String(y) === String(sq.year) ? "selected" : ""}>${y || "Undated"}</option>`).join("")}</select>
    <select id="sT"><option value="">Photos & videos</option><option value="p" ${sq.type === "p" ? "selected" : ""}>Photos</option><option value="v" ${sq.type === "v" ? "selected" : ""}>Videos</option></select></div>
    <div id="sRes" style="margin-top:12px"></div></div>`;
  const run = () => { sq.q = $("#sQ").value; sq.acc = $("#sA").value; sq.year = $("#sY").value; sq.type = $("#sT").value; sq.lim = 100; searchRun(); };
  let t; $("#sQ").oninput = () => { clearTimeout(t); t = setTimeout(run, 180); }; ["#sA", "#sY", "#sT"].forEach(s => $(s).onchange = run);
  searchRun(); $("#sQ").focus();
}
function searchRun() {
  const words = sq.q.trim().toLowerCase().split(/\s+/).filter(Boolean), hits = [];
  for (const a of state.accounts) { if (sq.acc && a.id !== sq.acc) continue;
    for (const f of uniqFiles(a)) { if (sq.year && String(f.y) !== String(sq.year)) continue; if (sq.type && f.k !== sq.type) continue;
      if (words.length) { const hay = (f.n + " " + albumsOf(a, f.h).join(" ")).toLowerCase(); if (!words.every(w => hay.includes(w))) continue; } hits.push({ a, f }); } }
  hits.sort((x, y) => y.f.t - x.f.t);
  const bytes = hits.reduce((s, x) => s + x.f.s, 0), res = $("#sRes");
  res.innerHTML = `<p class="mute" style="margin:0 0 8px"><b>${num(hits.length)}</b> matches · ${fmtBytes(bytes)}${hits.length > sq.lim ? ` · showing ${sq.lim}` : ""}</p>` + (hits.length ? `<div style="overflow:auto"><table><thead><tr><th title="Queue for upscaling">⭐</th><th></th><th>File</th><th>Account</th><th>Album</th><th>Date</th><th class="n">Size</th></tr></thead><tbody>${hits.slice(0, sq.lim).map(({ a, f }) => `<tr><td>${f.k === "p" ? qBox(a, f) : ""}</td><td style="width:56px">${thumbImg(f)}</td><td>${esc(f.n)}</td><td>${esc(a.name)}</td><td>${albumsOf(a, f.h).map(o => `<span class="tag">${esc(o)}</span>`).join("") || '<span class="mute">–</span>'}</td><td>${fmtDay(f.t)}</td><td class="n">${fmtBytes(f.s)}</td></tr>`).join("")}</tbody></table></div>${hits.length > sq.lim ? '<button class="btn ghost" id="sMore" style="margin-top:10px">Show more</button>' : ""}` : '<p class="mute">Nothing found.</p>');
  const m = $("#sMore"); if (m) m.onclick = () => { sq.lim += 200; searchRun(); };
  wireQueue(res);
}

/* ---------- Cleanup: what-if, largest files, screenshots & junk ---------- */
const JUNK = [[/screen[ _-]?shot|screenshot/i, "Screenshot"], [/screen[ _-]?record/i, "Screen recording"], [/^(img|vid)-\d{8}-wa\d+|whatsapp/i, "WhatsApp"], [/^fb_img|^received_|^image\d*\.(jpe?g|png)$/i, "Forwarded / social"]];
function junkReason(f) { for (const [re, r] of JUNK) if (re.test(f.n)) return r; if (f.k === "p" && f.s < 30000) return "Tiny image"; return ""; }
let cuMode = "whatif";
const BLUR_T = 100;
function extraKeys() { const s = new Set(); derived().groups.forEach(g => g.slice(1).forEach(e => s.add(e.acc.id + "|" + e.f.p))); return s; }
function rCleanup() {
  const el = $("#view"), A = state.accounts;
  if (!A.some(a => a.files.length)) { el.innerHTML = emptyState("Scan accounts to find the biggest files and junk."); return; }
  const d = derived(), ex = extraKeys();
  let h = `<div class="seg"><button data-m="whatif" class="${cuMode === "whatif" ? "on" : ""}">What-if simulator</button><button data-m="big" class="${cuMode === "big" ? "on" : ""}">Largest files</button><button data-m="junk" class="${cuMode === "junk" ? "on" : ""}">Screenshots & junk</button><button data-m="blur" class="${cuMode === "blur" ? "on" : ""}">Blurry photos</button></div>`;
  if (cuMode === "whatif") {
    const rows = A.map(a => { const dup = d.perAcc[a.id] || 0; let junk = 0, jn = 0; uniqFiles(a).forEach(f => { if (!ex.has(a.id + "|" + f.p) && junkReason(f)) { junk += f.s; jn++; } });
      const free = Math.max(0, a.totalGB - a.usedGB), f1 = free + dup / GIB, f2 = f1 + junk / GIB;
      return `<tr><td><b>${esc(a.name)}</b></td><td class="n">${free.toFixed(1)} GB</td><td class="n">+${fmtBytes(dup)}</td><td class="n"><b>${f1.toFixed(1)} GB</b></td><td class="n">+${fmtBytes(junk)} <span class="mute">(${num(jn)})</span></td><td class="n"><b>${f2.toFixed(1)} GB</b></td></tr>`; }).join("");
    h += `<div class="card"><h2>What if I clean up?</h2><p class="sub">Free space per account after removing exact duplicates, then screenshots/junk. Nothing is changed – this is a simulation.</p><div style="overflow:auto"><table><thead><tr><th>Account</th><th class="n">Free now</th><th class="n">Exact duplicates</th><th class="n">Free after</th><th class="n">Junk</th><th class="n">Free after both</th></tr></thead><tbody>${rows}</tbody></table></div><p class="mute" style="margin:10px 0 0">Google counts deleted items until you empty the trash (or 60 days pass).</p></div>`;
  } else if (cuMode === "blur") {
    const T = state.opts.blurT ?? BLUR_T, scored = [], missing = A.filter(a => a.files.length && a.analysis !== 2);
    A.forEach(a => uniqFiles(a).forEach(f => { if (f.k === "p" && f.bl != null && f.s >= 30000) scored.push({ a, f }); }));
    const hits = scored.filter(x => x.f.bl < T).sort((x, y) => x.f.bl - y.f.bl);
    if (!scored.length) h += `<div class="card empty"><h3>No sharpness data yet</h3><p>Blur detection measures each photo while scanning. ${missing.length ? "Rescan: " + missing.map(a => goLink("accounts", "row-" + a.id, esc(a.name))).join(", ") : goLink("accounts", "", "Scan an account")} to enable it.</p></div>`;
    else h += `<div class="card"><h2>Blurry photos</h2><p class="sub">Sharpness is measured on a downsized copy (higher = sharper). It is a guide: smooth subjects such as sky or walls can look "blurry" to a computer and intentionally soft portraits too. Always glance at the preview – the "find" link opens the original in Google Photos.</p>
      <div class="row" style="gap:16px"><label>Strictness <input type="range" id="blT" min="10" max="200" step="5" value="${T}" style="vertical-align:middle"> <b id="blV">${T}</b></label><span class="pill mute">${num(hits.length)} of ${num(scored.length)} photos below ${T}</span><span class="pill mute">${fmtBytes(hits.reduce((s, x) => s + x.f.s, 0))}</span></div>
      ${missing.length ? `<p class="mute" style="margin:8px 0 0">Not yet measured (older scan): ${missing.map(a => goLink("accounts", "row-" + a.id, "rescan " + esc(a.name))).join(", ")}</p>` : ""}</div>
      <div class="card"><div style="overflow:auto"><table><thead><tr><th title="Mark as deleted">✔</th><th title="Queue for upscaling">⭐</th><th>Preview</th><th>File</th><th class="n">Sharpness</th><th>Account</th><th>Date</th><th class="n">Size</th><th></th></tr></thead><tbody>${hits.slice(0, 150).map(({ a, f }) => `<tr class="${isDone(a, f) ? "doneRow" : ""}"><td>${doneBox(a, f)}</td><td>${qBox(a, f)}</td><td style="width:104px">${f.th ? `<img class="th big" src="${f.th}" alt="">` : thumbImg(f)}</td><td>${esc(f.n)}</td><td class="n"><b>${f.bl}</b></td><td>${esc(a.name)}</td><td>${fmtDay(f.t)}</td><td class="n">${fmtBytes(f.s)}</td><td><a href="${gpSearch(a, f)}" target="_blank" rel="noopener">find</a></td></tr>`).join("")}</tbody></table></div>${hits.length > 150 ? `<p class="mute">Showing the 150 blurriest of ${num(hits.length)}.</p>` : ""}</div>`;
  } else if (cuMode === "big") {
    const all = []; A.forEach(a => uniqFiles(a).forEach(f => all.push({ a, f }))); all.sort((x, y) => y.f.s - x.f.s);
    const top = all.slice(0, 100), tot = top.reduce((s, x) => s + x.f.s, 0);
    h += `<div class="card"><h2>100 largest files</h2><p class="sub">Together ${fmtBytes(tot)} – deleting a few big videos frees more than many small photos.</p><div style="overflow:auto"><table><thead><tr><th></th><th>File</th><th>Account</th><th>Album</th><th>Date</th><th class="n">Size</th><th></th></tr></thead><tbody>${top.map(({ a, f }) => `<tr><td style="width:56px">${thumbImg(f)}</td><td>${esc(f.n)}${(d.exact.get(f.h) || []).length > 1 ? ' <span class="pill warn">duplicate</span>' : ""}</td><td>${esc(a.name)}</td><td>${f.o ? esc(f.o) : '<span class="mute">–</span>'}</td><td>${fmtDay(f.t)}</td><td class="n"><b>${fmtBytes(f.s)}</b></td><td><a href="${gpSearch(a, f)}" target="_blank" rel="noopener">find</a></td></tr>`).join("")}</tbody></table></div></div>`;
  } else {
    const list = [], by = new Map(); A.forEach(a => uniqFiles(a).forEach(f => { const r = junkReason(f); if (r && !ex.has(a.id + "|" + f.p)) { list.push({ a, f, r }); const x = by.get(r) || { n: 0, b: 0 }; x.n++; x.b += f.s; by.set(r, x); } }));
    list.sort((x, y) => y.f.s - x.f.s); const done = list.filter(x => isDone(x.a, x.f)).length;
    h += `<div class="card"><h2>Screenshots & junk candidates</h2><p class="sub">Detected by file name and size only – blurry or bad photos need your own eyes. Tick items as you delete them in Google Photos.</p>
      <div class="row" style="margin-bottom:10px">${[...by].map(([r, x]) => `<span class="pill mute">${r}: ${num(x.n)} · ${fmtBytes(x.b)}</span>`).join("") || "<span class='mute'>None found.</span>"}</div>
      ${list.length ? `<p class="mute">${num(done)} of ${num(list.length)} marked done</p><div style="overflow:auto"><table><thead><tr><th></th><th></th><th>File</th><th>Why</th><th>Account</th><th>Date</th><th class="n">Size</th><th></th></tr></thead><tbody>${list.slice(0, 300).map(({ a, f, r }) => `<tr class="${isDone(a, f) ? "doneRow" : ""}"><td>${doneBox(a, f)}</td><td style="width:56px">${thumbImg(f)}</td><td>${esc(f.n)}</td><td><span class="tag">${r}</span></td><td>${esc(a.name)}</td><td>${fmtDay(f.t)}</td><td class="n">${fmtBytes(f.s)}</td><td><a href="${gpSearch(a, f)}" target="_blank" rel="noopener">find</a></td></tr>`).join("")}</tbody></table></div>${list.length > 300 ? `<p class="mute">Showing the 300 largest of ${num(list.length)}.</p>` : ""}` : ""}</div>`;
  }
  el.innerHTML = h;
  el.querySelectorAll(".seg button").forEach(b => b.onclick = () => { cuMode = b.dataset.m; rCleanup(); }); wireDone(el, rCleanup); wireQueue(el);
  const sl = $("#blT"); if (sl) { sl.oninput = () => { $("#blV").textContent = sl.value; }; sl.onchange = () => { state.opts.blurT = +sl.value; save(); rCleanup(); }; }
}

/* ---------- Year plan: which years belong in which account ---------- */
let planBig = true;
function planCompute() {
  const A = state.accounts.filter(a => a.totalGB > 0), d = derived(), idx = a => uniqFiles(a).reduce((s, f) => s + f.s, 0);
  const keepers = [...d.exact.values()].map(g => g[0]), hYear = new Map(keepers.map(e => [e.f.h, e.f.y])), byYear = new Map();
  for (const e of keepers) { const r = byYear.get(e.f.y) || { bytes: 0, n: 0 }; r.bytes += e.f.s; r.n++; byYear.set(e.f.y, r); }
  const slots = A.map(a => { const other = Math.max(0, a.usedGB * GIB - idx(a)); return { a, other, cap: Math.max(0, (a.totalGB * GIB - other) * 0.95), load: 0, years: [], incoming: [], incB: 0, out: [], outB: 0 }; }).sort((x, y) => planBig ? y.cap - x.cap : x.cap - y.cap);
  const ys = [...byYear.keys()].sort((a, b) => planBig ? b - a : a - b), assign = new Map(), left = []; let si = 0;
  for (const y of ys) { const b = byYear.get(y).bytes; while (si < slots.length && slots[si].load + b > slots[si].cap) si++; if (si < slots.length) { slots[si].load += b; slots[si].years.push(y); assign.set(y, slots[si]); } else left.push(y); }
  const unplaced = [];
  for (const y of left) { const b = byYear.get(y).bytes, s = slots.filter(s => s.load + b <= s.cap).sort((p, q) => (q.cap - q.load) - (p.cap - p.load))[0]; if (s) { s.load += b; s.years.push(y); assign.set(y, s); } else unplaced.push(y); }
  const has = new Map(slots.map(s => [s, new Set(s.a.files.map(f => f.h))]));
  for (const e of keepers) { const s = assign.get(e.f.y); if (s && !has.get(s).has(e.f.h)) { s.incoming.push(e); s.incB += e.f.s; } }
  for (const s of slots) { const seen = new Set(); for (const f of uniqFiles(s.a)) { if (f.h.startsWith("err-")) continue; const t = assign.get(hYear.get(f.h)); if (!t) continue; if (t !== s || seen.has(f.h)) { s.out.push(f); s.outB += f.s; } else seen.add(f.h); } s.years.sort((a, b) => a - b); }
  return { slots, byYear, unplaced, assign };
}
const yearRanges = ys0 => { const und = ys0.includes(0), ys = ys0.filter(Boolean).sort((a, b) => a - b); if (!ys.length) return und ? "Undated" : "–"; return yrng(ys) + (und ? ", Undated" : ""); };
const yrng = ys => { const o = []; let s = ys[0], p = s; for (const y of ys.slice(1).concat([null])) { if (y === p + 1) { p = y; continue; } o.push(s === p ? "" + s : s + "–" + p); s = y; p = y; } return o.join(", ") || "–"; };
function rPlan() {
  const el = $("#view"), A = state.accounts;
  if (!A.some(a => a.files.length)) { el.innerHTML = emptyState("Scan your accounts to plan which years go where."); return; }
  const P = planCompute(), totB = [...P.byYear.values()].reduce((s, r) => s + r.bytes, 0);
  const slotCard = (s, i) => { const pct = s.cap ? Math.min(100, s.load / s.cap * 100) : 0, freeAfter = s.a.totalGB - (s.other + s.load) / GIB;
    return `<div class="acc" style="--c:${color(state.accounts.indexOf(s.a))}"><div class="acc-h"><div class="acc-t"><div class="avatar">${esc(s.a.name[0] || "?").toUpperCase()}</div><div><b>${esc(s.a.name)}</b><small>${s.a.totalGB} GB plan</small></div></div></div>
      <div style="font-size:17px;font-weight:700;margin-top:10px">${s.years.length ? yearRanges(s.years) : "No years"}</div>
      <div class="meter ${pct >= 95 ? "hi" : ""}"><i style="width:${pct}%"></i></div>
      <div class="mrow"><span>${fmtBytes(s.load)} of photos</span><span><b>${freeAfter.toFixed(1)} GB</b> free afterwards</span></div>${s.incB / GIB > Math.max(0, s.a.totalGB - s.a.usedGB) ? `<div class="alert warn" style="margin:8px 0 0;padding:6px 10px"><span>Delete at least ${(s.incB / GIB - Math.max(0, s.a.totalGB - s.a.usedGB)).toFixed(1)} GB here before uploading.</span></div>` : ""}
      <div class="stats" style="grid-template-columns:repeat(2,1fr)"><div><span>To upload here</span><b>${num(s.incoming.length)}</b> <small class="mute">${fmtBytes(s.incB)}</small></div><div><span>To delete here</span><b>${num(s.out.length)}</b> <small class="mute">${fmtBytes(s.outB)}</small></div></div></div>`; };
  el.innerHTML = `<div class="card"><h2>Which years should live in which account?</h2><p class="sub">Photo Hub spreads whole years across your accounts so each fits its free space (with 5% headroom), counting every photo once. It fills accounts one by one, so it uses as few accounts as possible and leaves the rest free. Later years are usually the biggest, so they go to the largest account first.</p>
    <label><input type="checkbox" id="pBig" ${planBig ? "checked" : ""}> Newest years in the biggest account</label></div>
    ${P.unplaced.length ? `<div class="alert bad"><span><b>Years ${yearRanges(P.unplaced.sort((a, b) => a - b))} do not fit</b> in any account. Free space first (see Cleanup), buy more storage, or keep them where they are.</span></div>` : `<div class="alert ok"><span>All ${P.byYear.size} years (${fmtBytes(totB)} of unique photos) fit.</span></div>`}
    <div class="grid accs">${P.slots.map(slotCard).join("")}</div>
    ${planSavings(P)}
    <div class="card" style="margin-top:16px"><h2>Carry it out</h2><ol style="margin:0 0 12px;padding-left:18px;color:var(--ink2)"><li>Delete pure duplicates first if an account is nearly full (Duplicates page).</li><li>Run the copy script – it builds one folder per target account (<code>Consolidated/&lt;account&gt;/Year/Occasion</code>).</li><li>Upload each folder to its account at photos.google.com. Check the counts.</li><li>Only then delete the "to delete" files from the other accounts, and empty the trash.</li></ol>
    <div class="row"><button class="btn" id="pScript">Download copy script (Python)</button><button class="btn ghost" id="pCsv">Download plan (CSV)</button><button class="btn ghost" id="pDel">Download delete list (CSV)</button></div></div>`;
  el.querySelectorAll("[data-price]").forEach(i => i.onchange = () => { state.prices ||= {}; state.prices[i.dataset.price] = i.value === "" ? "" : Math.max(0, +i.value); save(); rPlan(); });
  const cu = $("#pCur"); if (cu) cu.onchange = () => { state.currency = cu.value.trim(); save(); rPlan(); };
  $("#pBig").onchange = e => { planBig = e.target.checked; rPlan(); };
  const used = new Set(), items = [];
  P.slots.forEach(s => s.incoming.sort((a, b) => a.f.t - b.f.t).forEach(e => { const dir = `${cleanName(s.a.name)}/${e.f.y || "Undated"}/${cleanName(e.f.o || "Unsorted")}`; let name = e.f.n, n = 1; while (used.has(dir + "/" + name)) { const dot = e.f.n.lastIndexOf("."); name = dot > 0 ? e.f.n.slice(0, dot) + "_" + (++n) + e.f.n.slice(dot) : e.f.n + "_" + (++n); } used.add(dir + "/" + name); items.push({ account: e.acc.name, src: e.f.p, dest: dir + "/" + name, bytes: e.f.s, target: s.a.name, year: e.f.y, occasion: e.f.o }); }));
  $("#pScript").onclick = () => dl("consolidate.py", pyScript(items), "text/x-python");
  $("#pCsv").onclick = () => dl("year-plan.csv", csv([["from_account", "source_path", "upload_to_account", "destination", "bytes", "year", "occasion"], ...items.map(p => [p.account, p.src, p.target, p.dest, p.bytes, p.year, p.occasion])]));
  $("#pDel").onclick = () => dl("year-plan-delete.csv", csv([["account", "file", "album", "year", "bytes", "reason"], ...P.slots.flatMap(s => s.out.map(f => [s.a.name, f.n, f.o, f.y, f.s, "belongs in another account or is an extra copy"]))]));
}

/* ---------- coverage heat-map (gap finder) ---------- */
let hmAcc = "";
function drawHeat() {
  const box = $("#heatBox"); if (!box) return;
  const A = state.accounts.filter(a => a.files.length && (!hmAcc || a.id === hmAcc)), cnt = new Map(); let max = 0, minY = 9999, maxY = 0;
  A.forEach(a => uniqFiles(a).forEach(f => { if (!f.y) return; const d = new Date(f.t), k = d.getFullYear() * 12 + d.getMonth(); cnt.set(k, (cnt.get(k) || 0) + 1); minY = Math.min(minY, d.getFullYear()); maxY = Math.max(maxY, d.getFullYear()); }));
  cnt.forEach(v => { if (v > max) max = v; });
  if (!maxY) { box.innerHTML = ""; return; }
  const now = new Date(), nowK = now.getFullYear() * 12 + now.getMonth(); let empty = 0, cells = "";
  for (let y = maxY; y >= minY; y--) { cells += `<div class="hy">${y}</div>`; for (let m = 0; m < 12; m++) { const k = y * 12 + m, c = cnt.get(k) || 0, future = k > nowK;
    if (!c && !future) empty++;
    cells += `<div class="${c ? "" : future ? "fut" : "gap"}" title="${MONTHS[m]} ${y}: ${c} files" style="${c ? `background:color-mix(in srgb,var(--brand) ${Math.round(14 + 86 * Math.sqrt(c / max))}%,var(--panel));color:${c / max > .35 ? "#fff" : "var(--ink2)"}` : ""}">${c || ""}</div>`; } }
  box.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><div><h2>Coverage by month</h2><p class="sub" style="margin:0">Red cells are months with no photos at all – often a missing account or a failed export. <b>${empty}</b> empty months between ${minY} and ${maxY}.</p></div><select id="hmA">${accOptions(hmAcc, true)}</select></div>
    <div class="heat" style="margin-top:12px"><div></div>${MONTHS.map(m => `<div class="hm">${m}</div>`).join("")}${cells}</div></div>`;
  $("#hmA").onchange = e => { hmAcc = e.target.value; drawHeat(); };
}

/* ---------- yearly routine ---------- */
const ROUTINE = ["Request a fresh Takeout export for each account", "Rescan every account (Accounts & scan)", "Review new duplicates and tick off what you delete", "Update storage numbers (or import them from 9Drive)", "Sign in once to every account so none becomes inactive", "Save a full backup (Backup & data)"];
function routineCard() {
  const y = new Date().getFullYear(); state.routine ||= {}; const r = state.routine[y] ||= {}, n = ROUTINE.filter((_, i) => r[i]).length;
  return `<div class="card noprint"><div class="row" style="justify-content:space-between"><h2>${y} routine <span class="pill ${n === ROUTINE.length ? "ok" : "mute"}">${n}/${ROUTINE.length}</span></h2><button class="btn ghost sm" id="rReset">Reset</button></div><p class="sub">A once-a-year checklist that keeps the library accurate. Progress is saved.</p>
    ${ROUTINE.map((t, i) => `<label style="display:block;padding:3px 0"><input type="checkbox" data-r="${i}" ${r[i] ? "checked" : ""}> ${t}</label>`).join("")}</div>`;
}
function wireRoutine() {
  const y = new Date().getFullYear();
  document.querySelectorAll("input[data-r]").forEach(i => i.onchange = () => { state.routine[y][i.dataset.r] = i.checked; save(); render(); });
  const b = $("#rReset"); if (b) b.onclick = () => { state.routine[y] = {}; save(); render(); };
}

/* ---------- backup to a (synced) file ---------- */
function markBackup() { state.lastBackup = Date.now(); save(); }
async function saveBackupFile(reuse) {
  if (state.demo) { toast("Demo data isn't backed up."); return; }
  const payload = JSON.stringify(state);
  try {
    if (!window.showSaveFilePicker) { dl("photohub-backup.json", payload, "application/json"); markBackup(); return; }
    let h = reuse ? await DB.get("backupHandle") : null;
    if (h && (await h.queryPermission({ mode: "readwrite" })) !== "granted" && (await h.requestPermission({ mode: "readwrite" })) !== "granted") h = null;
    if (!h) { h = await showSaveFilePicker({ suggestedName: "photohub-backup.json", types: [{ description: "Photo Hub backup", accept: { "application/json": [".json"] } }] }); await DB.set("backupHandle", h); }
    const w = await h.createWritable(); await w.write(payload); await w.close(); markBackup(); toast("Backup saved to " + h.name);
  } catch (e) { if (e.name !== "AbortError") toast("Backup failed: " + e.message); }
}

/* ---------- plan cost savings ---------- */
const TIERS = [15, 100, 200, 2000];
function planSavings(P) {
  const cur = state.currency || "", pr = state.prices ||= {}, money = v => cur + (Math.round(v * 100) / 100).toLocaleString();
  const rows = P.slots.map(s => {
    const need = (s.other + s.load) / GIB * 1.1, tier = TIERS.find(t => t >= need), costNow = +s.a.planCost || 0;
    const newCost = tier === 15 ? 0 : (pr[tier] === "" || pr[tier] == null ? null : +pr[tier]);
    const shrink = tier != null && tier < s.a.totalGB, save = shrink && costNow > 0 && newCost != null ? costNow - newCost : null;
    return { s, need, tier, costNow, newCost, shrink, save };
  });
  const total = rows.reduce((t, r) => t + (r.save > 0 ? r.save : 0), 0), nowTotal = rows.reduce((t, r) => t + r.costNow, 0);
  return `<div class="card" style="margin-top:16px"><h2>Could this save money?</h2><p class="sub">After the plan, each account only needs room for its own years plus Gmail/Drive (10% headroom). If that fits a smaller Google One tier – or the free 15 GB – you can downgrade or cancel. Enter what you pay (Accounts page) and the current price of each tier in your country; Photo Hub never guesses prices.</p>
    <div class="row" style="margin-bottom:12px">Currency <input type="text" id="pCur" value="${esc(cur)}" placeholder="₹ / $ / €" size="4"> ${[100, 200, 2000].map(t => `<label>${t >= 1000 ? t / 1000 + " TB" : t + " GB"} <input type="number" min="0" step="0.01" data-price="${t}" value="${pr[t] ?? ""}" style="width:80px" placeholder="/ month"></label>`).join("")}</div>
    <div style="overflow:auto"><table><thead><tr><th>Account</th><th class="n">Plan now</th><th class="n">Needs after plan</th><th>Smallest tier that fits</th><th class="n">Saving / month</th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${esc(r.s.a.name)}</b></td><td class="n">${r.s.a.totalGB} GB${r.costNow ? " · " + money(r.costNow) : ""}</td><td class="n">${r.need.toFixed(1)} GB</td><td>${r.tier == null ? "Larger than 2 TB" : r.tier === 15 ? (r.s.a.totalGB > 15 ? "Free 15 GB – could be cancelled" : "Fits the free 15 GB") : (r.tier >= 1000 ? r.tier / 1000 + " TB" : r.tier + " GB")}${r.shrink ? ' <span class="pill ok">downgrade</span>' : ""}</td><td class="n">${r.save != null ? "<b>" + money(r.save) + "</b>" : r.shrink ? '<span class="mute">enter cost &amp; prices</span>' : '<span class="mute">–</span>'}</td></tr>`).join("")}</tbody></table></div>
    ${total > 0 ? `<div class="alert ok" style="margin:12px 0 0"><span>Potential saving: <b>${money(total)} per month</b> (${money(total * 12)} a year) of ${money(nowTotal)} now.</span></div>` : ""}</div>`;
}

/* ---------- reminders (.ics) ---------- */
function downloadReminders() {
  const pad = n => String(n).padStart(2, "0"), ymd = d => d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()), stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z", today = new Date(), lines = [];
  const ev = (uid, start, summary, desc, rrule) => { lines.push("BEGIN:VEVENT", `UID:${uid}@photohub`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd(start)}`, `SUMMARY:${summary}`, `DESCRIPTION:${desc}`, rrule, "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-P1D", "DESCRIPTION:Reminder", "END:VALARM", "END:VEVENT"); };
  const ics = t => String(t).replace(/([\\;,])/g, "\\$1").replace(/\n/g, "\\n");
  lines.push("BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Photo Hub//Reminders//EN", "CALSCALE:GREGORIAN");
  state.accounts.forEach((a, i) => { let start = a.lastLogin ? new Date(new Date(a.lastLogin).getTime() + 180 * 864e5) : new Date(today.getTime() + (7 + i) * 864e5); if (start < today) start = new Date(today.getTime() + (7 + i) * 864e5);
    ev("signin-" + a.id, start, ics("Sign in to " + a.name), ics("Sign in once so Google does not treat the account as inactive (content can be deleted after 2 years of no activity)."), "RRULE:FREQ=MONTHLY;INTERVAL=6"); });
  const next = (m, d) => { const x = new Date(today.getFullYear(), m, d); return x < today ? new Date(today.getFullYear() + 1, m, d) : x; };
  ev("rescan", next(5, 15), ics("Photo Hub: request new Takeouts, rescan and back up"), ics("Open Photo Hub and run the routine checklist on the Overview page."), "RRULE:FREQ=MONTHLY;INTERVAL=6");
  ev("yearly", next(0, 5), ics("Photo Hub: yearly review"), ics("Review duplicates, cleanup and the year plan; save a backup."), "RRULE:FREQ=YEARLY");
  lines.push("END:VCALENDAR"); dl("photohub-reminders.ics", lines.join("\r\n") + "\r\n", "text/calendar");
}

/* ---------- Memories: on this day + year in review ---------- */
let memWin = 0, memYear = "";
function rMemories() {
  const el = $("#view"), A = state.accounts.filter(a => a.files.length);
  if (!A.length) { el.innerHTML = emptyState("Scan an account to see your memories."); return; }
  const all = []; A.forEach(a => uniqFiles(a).forEach(f => all.push({ a, f })));
  const years = [...new Set(all.map(x => x.f.y))].filter(Boolean).sort((a, b) => b - a); if (!memYear || !years.includes(+memYear)) memYear = years[0];
  const now = new Date(), doy = d => Math.floor((new Date(2001, d.getMonth(), d.getDate()) - new Date(2001, 0, 1)) / 864e5), t0 = doy(now);
  const byYear = new Map(); all.forEach(x => { const d = new Date(x.f.t), diff = Math.min(Math.abs(doy(d) - t0), 365 - Math.abs(doy(d) - t0)); if (x.f.y && diff <= memWin && d.getFullYear() !== now.getFullYear()) { let l = byYear.get(d.getFullYear()); if (!l) byYear.set(d.getFullYear(), l = []); l.push(x); } });
  const tile = x => `<figure>${x.f.th ? `<img src="${x.f.th}" alt="" loading="lazy" title="${esc(x.f.n)} · ${esc(x.a.name)}">` : `<div class="ph">${x.f.k === "v" ? "🎞" : "🖼"}</div>`}<figcaption>${fmtDay(x.f.t).slice(5)} · ${esc(x.f.n.slice(0, 16))}</figcaption></figure>`;
  let h = `<div class="card"><div class="row" style="justify-content:space-between"><div><h2>On this day – ${MONTHS[now.getMonth()]} ${now.getDate()}</h2><p class="sub" style="margin:0">Photos taken on this date in earlier years, across all accounts</p></div>
    <label>Window <select id="mW"><option value="0" ${memWin === 0 ? "selected" : ""}>exact day</option><option value="3" ${memWin === 3 ? "selected" : ""}>±3 days</option><option value="7" ${memWin === 7 ? "selected" : ""}>±7 days</option></select></label></div>
    ${byYear.size ? [...byYear].sort((a, b) => b[0] - a[0]).map(([y, l]) => `<h3 style="margin:16px 0 6px;font-size:14px">${y} <span class="mute">· ${now.getFullYear() - y} year${now.getFullYear() - y > 1 ? "s" : ""} ago · ${num(l.length)} photo${l.length > 1 ? "s" : ""}</span></h3><div class="mem">${l.slice(0, 12).map(tile).join("")}</div>`).join("") : '<p class="mute" style="margin-top:12px">No photos on this date – try a wider window.</p>'}</div>`;
  const yr = all.filter(x => String(x.f.y) === String(memYear)), months = new Array(12).fill(0), days = new Map(), alb = new Map(), acc = new Map(); let vids = 0, bytes = 0;
  yr.forEach(x => { const d = new Date(x.f.t); months[d.getMonth()]++; const k = fmtDay(x.f.t); days.set(k, (days.get(k) || 0) + 1); albumsOf(x.a, x.f.h).forEach(o => alb.set(o, (alb.get(o) || 0) + 1)); acc.set(x.a.name, (acc.get(x.a.name) || 0) + 1); if (x.f.k === "v") vids++; bytes += x.f.s; });
  const bm = months.indexOf(Math.max(...months)), bd = [...days].sort((a, b) => b[1] - a[1])[0], mx = Math.max(...months, 1);
  const pick = []; for (let m = 0; m < 12; m++) yr.filter(x => new Date(x.f.t).getMonth() === m && x.f.th && x.f.k === "p").sort((p, q) => (q.f.bl || 0) - (p.f.bl || 0)).slice(0, 3).forEach(x => pick.push(x));
  h += `<div class="card"><div class="row" style="justify-content:space-between"><div><h2>Year in review</h2><p class="sub" style="margin:0">Sharpest photos from each month, plus the year in numbers</p></div><label>Year <select id="mY">${years.map(y => `<option ${String(y) === String(memYear) ? "selected" : ""}>${y}</option>`).join("")}</select></label></div>
    <div class="grid kpis" style="margin:14px 0"><div class="kpi"><div class="l">Photos & videos</div><div class="v">${num(yr.length)}</div><div class="d">${num(vids)} videos · ${fmtBytes(bytes)}</div></div>
    <div class="kpi"><div class="l">Busiest month</div><div class="v">${MONTHS[bm]}</div><div class="d">${num(months[bm])} files</div></div>
    <div class="kpi"><div class="l">Busiest day</div><div class="v" style="font-size:20px;padding-top:4px">${bd ? bd[0] : "–"}</div><div class="d">${bd ? num(bd[1]) + " files" : ""}</div></div>
    <div class="kpi"><div class="l">Accounts</div><div class="v">${acc.size}</div><div class="d">${[...acc].map(([n, c]) => esc(n.split("@")[0]) + " " + num(c)).join(" · ")}</div></div></div>
    <div class="bars" style="margin-bottom:8px">${months.map((c, m) => `<div class="barc"><span>${c || ""}</span><div class="bar" style="height:${c ? Math.max(4, c / mx * 90) : 0}px"></div><i>${MONTHS[m]}</i></div>`).join("")}</div>
    ${alb.size ? `<div style="margin:10px 0">${[...alb].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([o, n]) => `<span class="tag">${esc(o)} (${n})</span>`).join("")}</div>` : ""}
    ${pick.length ? `<div class="mem">${pick.map(tile).join("")}</div>` : '<p class="mute">No thumbnails yet – turn on thumbnails and rescan to see a photo mosaic.</p>'}</div>`;
  el.innerHTML = h; $("#mW").onchange = e => { memWin = +e.target.value; rMemories(); }; $("#mY").onchange = e => { memYear = e.target.value; rMemories(); };
}
