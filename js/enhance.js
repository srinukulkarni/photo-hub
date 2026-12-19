"use strict";
/* Photo Hub – Upscale / Enhance view (runs entirely in the browser; models are bundled in /vendor). */

const _scripts = {};
const loadScript = src => _scripts[src] ||= new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => { delete _scripts[src]; rej(new Error("could not load " + src)); }; document.head.appendChild(s); });
const hostedOnly = () => location.protocol === "file:";

/* ---- queue: photos the user marked for enhancement in Search / Cleanup ---- */
const qKey = (a, f) => a.id + "|" + f.h + "|" + f.p;
const inQueue = (a, f) => !!(state.upQueue && state.upQueue[qKey(a, f)]);
const qBox = (a, f) => `<input type="checkbox" data-q="${esc(qKey(a, f))}" data-qn="${esc(f.n)}" data-qa="${esc(a.name)}" data-qp="${esc(f.p)}" data-qs="${f.s}" ${inQueue(a, f) ? "checked" : ""} title="Queue for upscaling / enhancement">`;
function wireQueue(root) {
  root.querySelectorAll("input[data-q]").forEach(i => i.onchange = () => {
    state.upQueue ||= {};
    if (i.checked) state.upQueue[i.dataset.q] = { n: i.dataset.qn, a: i.dataset.qa, p: i.dataset.qp, s: +i.dataset.qs }; else delete state.upQueue[i.dataset.q];
    save(); toast(Object.keys(state.upQueue).length + " photo(s) queued for enhancement");
  });
}

/* ---- store-only ZIP writer (for "download all") ---- */
const _crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
async function crc32(blob) { const b = new Uint8Array(await blob.arrayBuffer()); let c = -1; for (let i = 0; i < b.length; i++) c = _crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
async function makeZip(files) {
  const enc = new TextEncoder(), parts = [], cen = [], now = new Date(), dt = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), dd = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = await crc32(f.blob), sz = f.blob.size, h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, dt, true); h.setUint16(12, dd, true); h.setUint32(14, crc, true); h.setUint32(18, sz, true); h.setUint32(22, sz, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h.buffer, name, f.blob);
    const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(12, dt, true); c.setUint16(14, dd, true); c.setUint32(16, crc, true); c.setUint32(20, sz, true); c.setUint32(24, sz, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    cen.push(c.buffer, name); off += 30 + name.length + sz;
  }
  const cdSize = cen.reduce((s, b) => s + b.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cen, e.buffer], { type: "application/zip" });
}

/* ---- enhancement engines ---- */
const UP = { cache: {}, files: [], results: [], busy: false, cancel: false, opts: { method: "slim", scale: 2, fmt: "jpeg", skipAbove: 2000 } };
function fastUpscale(src, scale) { // stepwise bicubic-style resize + gentle unsharp mask
  let w = src.width, h = src.height, cur = src; const tw = Math.round(w * scale), th = Math.round(h * scale);
  while (w < tw) { w = Math.min(tw, Math.round(w * 1.5)); h = Math.min(th, Math.round(h * 1.5)); const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(cur, 0, 0, w, h); cur = c; }
  const out = document.createElement("canvas"); out.width = tw; out.height = th; const ctx = out.getContext("2d"); ctx.imageSmoothingQuality = "high"; ctx.drawImage(cur, 0, 0, tw, th);
  const id = ctx.getImageData(0, 0, tw, th), d = id.data, cp = new Uint8ClampedArray(d), k = 0.6;
  for (let y = 1; y < th - 1; y++) for (let x = 1; x < tw - 1; x++) { const i = (y * tw + x) * 4; for (let c = 0; c < 3; c++) { const v = cp[i + c] * 5 - cp[i + c - 4] - cp[i + c + 4] - cp[i + c - tw * 4] - cp[i + c + tw * 4]; d[i + c] = cp[i + c] + (v - cp[i + c]) * k * 0.5; } }
  ctx.putImageData(id, 0, 0); return out;
}
async function aiUpscaler(kind, scale) {
  const key = kind + scale; if (UP.cache[key]) return UP.cache[key];
  await loadScript("vendor/tf.min.js"); await loadScript("vendor/upscaler.min.js");
  const file = `vendor/esrgan-${kind}-x${scale}.js`, glob = (kind === "slim" ? "ESRGANSlim" : "ESRGANMedium") + scale + "x";
  await loadScript(file);
  return UP.cache[key] = new Upscaler({ model: { ...window[glob], path: `vendor/models/esrgan-${kind}/x${scale}/model.json` } });
}
async function enhanceOne(file, o, onTile) {
  const bm = await createImageBitmap(file), long = Math.max(bm.width, bm.height);
  if (long > o.skipAbove) { bm.close(); return { skip: `already ${long}px (limit ${o.skipAbove}px)` }; }
  if (bm.width * bm.height * o.scale * o.scale > 24e6) { bm.close(); return { skip: "result would exceed 24 megapixels" }; }
  const src = document.createElement("canvas"); src.width = bm.width; src.height = bm.height; src.getContext("2d").drawImage(bm, 0, 0); bm.close();
  let out;
  if (o.method === "fast") out = fastUpscale(src, o.scale);
  else {
    const up = await aiUpscaler(o.method, o.scale), url = await up.upscale(src, { patchSize: 64, padding: 2, progress: p => onTile && onTile(p) });
    const im = new Image(); im.src = url; await im.decode(); out = document.createElement("canvas"); out.width = im.width; out.height = im.height; out.getContext("2d").drawImage(im, 0, 0);
  }
  const type = o.fmt === "png" ? "image/png" : "image/jpeg", blob = await new Promise(r => out.toBlob(r, type, 0.92));
  return { blob, w: out.width, h: out.height, ow: src.width, oh: src.height };
}

/* ---- view ---- */
function rEnhance() {
  const el = $("#view"), q = Object.entries(state.upQueue || {}), names = new Set(UP.files.map(f => f.name + "|" + f.size));
  const matched = q.filter(([, v]) => names.has(v.n + "|" + v.s)).length, o = UP.opts;
  el.innerHTML = `
  <div class="card"><h2>Upscale & enhance photos</h2>
    <p class="sub">Make small or low-resolution photos bigger and a little crisper. Photo Hub never keeps your pictures, so choose the original files again (from your Takeout folder). Results are saved to your computer – upload them to Google Photos as new photos; Google Photos cannot replace an existing one.</p>
    ${hostedOnly() ? `<div class="alert warn"><span>The AI models load over the web, so AI modes need the hosted site (or a local web server). "Fast" works everywhere.</span></div>` : ""}
    <div class="alert info" style="margin-bottom:0"><span>AI upscaling invents plausible detail; it cannot recover what was never captured. It works best on small or soft photos, and is slow on big ones.</span></div></div>
  <div class="card"><h2>1 · Photos ${q.length ? `<span class="pill ${matched === q.length && q.length ? "ok" : "mute"}">${matched} of ${q.length} queued found</span>` : ""}</h2>
    ${q.length ? `<p class="sub">Queued from Search / Cleanup – locate these in your Takeout and select them below:</p><div style="overflow:auto;max-height:220px"><table><tbody>${q.map(([k, v]) => `<tr><td style="width:24px">${names.has(v.n + "|" + v.s) ? "✅" : "⬜"}</td><td>${esc(v.n)}</td><td class="mute">${esc(v.a)}</td><td class="mute" style="word-break:break-all">${esc(v.p)}</td><td><button class="btn sm danger" data-qrm="${esc(k)}">✕</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="sub">Tip: tick the ⭐ box next to photos in <a href="#" data-go="search">Search</a> or <a href="#" data-go="cleanup">Cleanup → Blurry</a> to queue them here. Or just choose any images.</p>`}
    <div class="row" style="margin-top:10px"><button class="btn" id="eChoose">Choose photos…</button><span class="mute" id="eCount">${UP.files.length ? UP.files.length + " selected" : "none selected"}</span>${UP.files.length ? '<button class="btn ghost sm" id="eClear">Clear</button>' : ""}</div><input type="file" id="eFiles" accept="image/*" multiple hidden></div>
  <div class="card"><h2>2 · Quality</h2><div class="row" style="gap:18px">
    <label>Method <select id="eM"><option value="slim" ${o.method === "slim" ? "selected" : ""}>AI – standard (ESRGAN slim, faster)</option><option value="medium" ${o.method === "medium" ? "selected" : ""}>AI – high quality (ESRGAN medium, slower)</option><option value="fast" ${o.method === "fast" ? "selected" : ""}>Fast – smooth resize + sharpen (no AI)</option></select></label>
    <label>Scale <select id="eS"><option value="2" ${o.scale === 2 ? "selected" : ""}>2×</option><option value="4" ${o.scale === 4 ? "selected" : ""}>4×</option></select></label>
    <label>Save as <select id="eF"><option value="jpeg" ${o.fmt === "jpeg" ? "selected" : ""}>JPEG</option><option value="png" ${o.fmt === "png" ? "selected" : ""}>PNG (larger)</option></select></label>
    <label>Skip photos longer than <input type="number" id="eK" min="200" step="100" value="${o.skipAbove}" style="width:80px"> px</label></div></div>
  <div class="card"><div class="row"><button class="btn" id="eRun" ${UP.busy ? "disabled" : ""}>3 · Enhance ${UP.files.length || ""} photo(s)</button><button class="btn ghost" id="eStop" ${UP.busy ? "" : "disabled"}>Stop</button><span class="mute" id="eMsg"></span></div><div class="meter" style="margin-top:12px"><i id="eBar" style="width:0%;background:var(--brand)"></i></div></div>
  <div id="eRes">${enhanceResultsHtml()}</div>`;
  $("#eChoose").onclick = () => $("#eFiles").click();
  $("#eFiles").onchange = e => { UP.files = [...e.target.files]; rEnhance(); };
  const c = $("#eClear"); if (c) c.onclick = () => { UP.files = []; rEnhance(); };
  $("#eM").onchange = e => o.method = e.target.value; $("#eS").onchange = e => o.scale = +e.target.value; $("#eF").onchange = e => o.fmt = e.target.value; $("#eK").onchange = e => o.skipAbove = Math.max(200, +e.target.value || 2000);
  $("#eRun").onclick = enhanceRunAll; $("#eStop").onclick = () => { UP.cancel = true; };
  el.querySelectorAll("[data-qrm]").forEach(b => b.onclick = () => { delete state.upQueue[b.dataset.qrm]; save(); rEnhance(); });
  wireResults();
}
function enhanceResultsHtml() {
  if (!UP.results.length) return "";
  const ok = UP.results.filter(r => r.blob);
  return `<div class="card"><div class="row" style="justify-content:space-between"><h2>Results (${ok.length} of ${UP.results.length})</h2>${ok.length ? '<button class="btn" id="eZip">Download all (ZIP)</button>' : ""}</div>
   <div style="overflow:auto"><table><thead><tr><th>Before</th><th>After</th><th>File</th><th class="n">Size</th><th></th></tr></thead><tbody>${UP.results.map((r, i) => `<tr><td>${r.before ? `<img class="th" style="width:64px;height:64px" src="${r.before}">` : ""}</td><td>${r.url ? `<img class="th" style="width:64px;height:64px" src="${r.url}">` : ""}</td>
     <td>${esc(r.name)}${r.skip ? `<div class="mute">Skipped: ${esc(r.skip)}</div>` : r.err ? `<div style="color:var(--bad)">Failed: ${esc(r.err)}</div>` : ""}</td>
     <td class="n">${r.blob ? `${r.ow}×${r.oh} → <b>${r.w}×${r.h}</b><div class="mute">${fmtBytes(r.blob.size)} · ${(r.ms / 1000).toFixed(1)} s</div>` : ""}</td><td>${r.blob ? `<button class="btn sm ghost" data-dl="${i}">Download</button>` : ""}</td></tr>`).join("")}</tbody></table></div></div>`;
}
function wireResults() {
  document.querySelectorAll("[data-dl]").forEach(b => b.onclick = () => { const r = UP.results[+b.dataset.dl], a = document.createElement("a"); a.href = r.url; a.download = r.outName; a.click(); });
  const z = $("#eZip"); if (z) z.onclick = async () => { const files = UP.results.filter(r => r.blob).map(r => ({ name: r.outName, blob: r.blob })); const b = await makeZip(files); dl("enhanced-photos.zip", b, "application/zip"); };
}
async function enhanceRunAll() {
  if (!UP.files.length) { toast("Choose some photos first."); return; }
  if (UP.opts.method !== "fast" && hostedOnly()) { toast("AI modes need the hosted site. Choose Fast, or open the website."); return; }
  UP.busy = true; UP.cancel = false; UP.results.forEach(r => r.url && URL.revokeObjectURL(r.url)); UP.results = []; const o = { ...UP.opts }, files = UP.files; $("#eRun").disabled = true; $("#eStop").disabled = false;
  for (let i = 0; i < files.length && !UP.cancel; i++) {
    const f = files[i], dot = f.name.lastIndexOf("."), outName = (dot > 0 ? f.name.slice(0, dot) : f.name) + `_${o.scale}x.${o.fmt === "png" ? "png" : "jpg"}`, r = { name: f.name, outName };
    $("#eMsg").textContent = `${i + 1} / ${files.length}: ${f.name}${o.method === "fast" ? "" : " (first run loads the AI model…)"}`; $("#eBar").style.width = (i / files.length * 100) + "%";
    await new Promise(r => setTimeout(r, 30));
    const t0 = performance.now();
    try { r.before = URL.createObjectURL(f); const x = await enhanceOne(f, o, p => { $("#eBar").style.width = ((i + p) / files.length * 100) + "%"; }); Object.assign(r, x); if (x.blob) r.url = URL.createObjectURL(x.blob); } catch (e) { r.err = e.message; }
    r.ms = performance.now() - t0; UP.results.push(r); $("#eRes").innerHTML = enhanceResultsHtml(); wireResults();
  }
  UP.busy = false; if (view === "enhance") { $("#eBar").style.width = "100%"; $("#eRun").disabled = false; $("#eStop").disabled = true; $("#eMsg").textContent = UP.cancel ? "Stopped." : "Done."; }
}
