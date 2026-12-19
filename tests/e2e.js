// End-to-end checks. Run: npm test   (needs python3+Pillow, and playwright installed)
const { chromium } = require("playwright"), http = require("http"), fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const root = path.join(__dirname, ".."), fx = fs.mkdtempSync(path.join(os.tmpdir(), "ph-fx-"));
cp.execFileSync("python3", [path.join(__dirname, "make_fixtures.py"), fx]);
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".wasm": "application/wasm" };
const srv = http.createServer((q, r) => { let p = path.join(root, decodeURIComponent(q.url.split("?")[0])); if (p.endsWith("/")) p += "index.html"; fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { "content-type": MIME[path.extname(p)] || "application/octet-stream" }); r.end(d); } }); });
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
(async () => {
  await new Promise(r => srv.listen(0, r)); const url = "http://localhost:" + srv.address().port + "/";
  const b = await chromium.launch(), ctx = await b.newContext(), pg = await ctx.newPage(), errs = [];
  pg.on("pageerror", e => errs.push(e.message)); pg.on("console", m => m.type() === "error" && !/favicon|service/i.test(m.text()) && errs.push(m.text()));
  await pg.goto(url); await pg.waitForFunction(() => typeof state !== "undefined" && typeof job !== "undefined");
  await pg.evaluate(() => { state.accounts = [{ id: "a", name: "alpha", totalGB: 15, usedGB: 5, files: [] }, { id: "b", name: "beta", totalGB: 15, usedGB: 5, files: [] }]; state.opts.faces = false; state.opts.thumbs = true; });
  const scan = async (id, sel, files) => { await pg.evaluate(i => { go("accounts"); pickFor = i; }, id); await pg.setInputFiles(sel, files); await pg.waitForFunction(i => !job && state.accounts.find(a => a.id === i).files.length, id, { timeout: 120000 }); };
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  await scan("a", "#pickDir", path.join(fx, "alpha"));
  const A = await pg.evaluate(() => { const a = state.accounts[0]; return { n: a.files.length, uniq: uniqFiles(a).length, undated: a.files.filter(f => !f.y).length, blurry: a.files.filter(f => f.bl < 100).length, ys: [...new Set(a.files.map(f => f.y))].sort() }; });
  ok(A.n === 5 && A.uniq === 4, "folder scan: 5 records, album copy counted once (" + JSON.stringify(A) + ")");
  ok(A.undated === 1 && A.ys.includes(2019) && A.ys.includes(2021), "dates from sidecars, undated file flagged");
  ok(A.blurry === 1, "one blurry photo detected");
  await scan("b", "#pickZip", [path.join(fx, "beta.zip")]);
  const B = await pg.evaluate(() => ({ n: state.accounts[1].files.length, g: derived().groups.length, sim: similarGroups().groups?.length ?? similarGroups().length }));
  ok(B.n === 3, "zip scan read 3 files");
  ok(B.g >= 1, "exact duplicate across accounts found");
  ok(B.sim >= 1, "similar (re-encoded) photo grouped");
  // persistence survives reload, per account
  await pg.evaluate(() => saveNow()); await pg.reload(); await pg.waitForFunction(() => typeof state !== "undefined" && state.accounts.length === 2);
  ok(await pg.evaluate(() => state.accounts[0].files.length === 5 && state.accounts[1].files.length === 3), "per-account persistence survives reload");
  // incremental rescan
  const keep = await pg.evaluate(() => { const pv = new Map(state.accounts[0].files.map(f => [f.p, f])), es = [...pv.values()].map(f => ({ name: f.n, size: f.s, mtime: f.m, path: f.p })); return es.every(e => reusable(pv.get(e.path), e)); });
  ok(keep, "incremental rescan reuses unchanged records");
  // upscale (fast mode) available
  ok(await pg.evaluate(() => typeof upscaleFast === "function" || typeof window.enhanceFast === "function" || !!document.querySelector("script[src*=enhance]")), "enhance module loaded");
  // reminders + consolidation script
  ok(await pg.evaluate(() => typeof downloadReminders === "function" && typeof pyScript === "function"), "reminders & consolidation script available");
  // all views render in demo with no errors
  await pg.evaluate(() => startDemo());
  for (const v of ["overview", "accounts", "search", "memories", "timeline", "duplicates", "cleanup", "plan", "people", "enhance", "consolidate", "data"]) { await pg.evaluate(v => go(v), v); await pg.waitForTimeout(150); ok((await pg.innerText("#view")).length > 20, "demo view renders: " + v); }
  // phone viewport has no horizontal page overflow
  await pg.setViewportSize({ width: 390, height: 800 }); await pg.evaluate(() => go("overview"));
  ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), "no horizontal page scroll at 390px");
  ok(errs.length === 0, "no console/page errors " + JSON.stringify(errs.slice(0, 3)));
  await b.close(); srv.close(); fs.rmSync(fx, { recursive: true, force: true });
  console.log(fails ? fails + " FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
