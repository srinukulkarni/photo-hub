# Architecture

Static site, no build step. Scripts share one global scope and load in this order: `analyze.js` → `extras.js` → `enhance.js` → `app.js` (`app.js` calls `init()`).

| File | Role |
|---|---|
| `js/analyze.js` | hashing (SHA-256 prefix + size), dHash, blur score, thumbnail. Also runs inside `scanworker.js`. |
| `js/app.js` | state, persistence, scanning, Takeout/zip parsing, dashboard, accounts, timeline, duplicates, people, consolidation, data page |
| `js/extras.js` | search, cleanup, year plan, heat-map, reminders, memories, backup file |
| `js/enhance.js` | upscaling queue (TF.js + ESRGAN in `vendor/`) and ZIP writer |
| `sw.js` | offline cache (app shell network-first, `vendor/` cache-first) |
| `tests/` | fixture generator and Playwright end-to-end test |

**Persistence:** IndexedDB database `photohub`, store `kv`: `meta` (accounts without files, options, people, plan state) and one `acc:<id>` record per account's file list, rewritten only when that list changes. The older single `state` record is migrated on first load.

**File record:** `n` name, `s` size, `t` taken time, `y` year (0 = undated), `o` album, `h` content hash, `ph` perceptual hash, `th` thumbnail, `bl` blur score, `k` p/v, `p` path, `src` date source, `m` mtime, `f`/`fs` faces, `vt` video thumbnail done.

**Demo mode** never writes to storage.
