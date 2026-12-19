# Photo Hub

A professional, local-first portal for family photos spread across several Google accounts. It answers:

- **Which year and occasion** is in which account?
- **How much space is left** in each account, and when did you last sign in?
- **What is duplicated** – exactly or visually – within and across accounts?

Everything runs in your browser. Photos are never uploaded; only a small index (names, dates, sizes, hashes) is kept in IndexedDB.

## Run
Open `index.html` in Chrome or Edge. No build, no server.

## Why Takeout instead of Google login
Since March 2025 the Google Photos API only exposes photos an app uploaded itself, so existing libraries can't be listed by logging in. Google also gives other sites no way to read storage quota or last sign-in. So: export each account with [Google Takeout](https://takeout.google.com) (Google Photos) and type quota / last sign-in into the Accounts page.

## Features
| Area | What it does |
|---|---|
| **Overview dashboard** | KPIs; one card per account with free space, photos, videos, date range, albums, last sign-in, reclaimable space; yearly stacked chart; alerts (almost full, inactive > 18 months, cross-account duplicates) |
| **Scan** | Unzipped Takeout folders **or** `.zip` files read directly in the browser (incl. zip64); dates from JSON sidecars → filename → file time |
| **Year × Occasion** | Counts per year per account with album names |
| **Duplicates** | Exact (SHA-256) and similar (perceptual dHash) groups with a suggested keeper |
| **People** *(experimental)* | Optional face grouping via face-api.js (models downloaded from a CDN once) |
| **Consolidate** | Choose a target account; get what's missing, fit check against free space, a Python copy script building `Consolidated/Year/Occasion/`, plan CSV and "safe to delete" CSV |
| **9Drive import** *(optional)* | Pull real total/used storage for each Google account from your self-hosted [9Drive](https://github.com/zenhosta/9drive): paste the JSON from `GET /connected-accounts`, or connect directly (needs CORS allowing this page's origin) |
| **Search** | Find any file or album across all accounts, with thumbnails |
| **Cleanup** | What-if free-space simulator, 100 largest files, screenshot/WhatsApp/tiny-image finder |
| **Year plan** | Assigns whole years to accounts so each fits its free space; per-account upload folders, copy script and delete list |
| **Deletion checklist** | Tick off duplicates/junk as you remove them in Google Photos, with a "find" link per file; progress is kept |
| **Coverage heat-map** | Month-by-month grid that exposes gaps (missing accounts, failed exports) |
| **Routine & reminders** | Yearly checklist, stale-scan and backup warnings, "what's new since last scan" |
| **Backup** | Save/re-save the full index to a file you choose (e.g. a Google Drive/Dropbox folder); print the Overview as PDF |
| **Blurry photos** | Sharpness score (Laplacian variance) measured at scan time, adjustable strictness, previews and checklist |
| **People timeline** | Face grouping (bundled models); per person: first/last seen, photos per year, one face per year, occasions, photo list; same name merges groups |
| **Upscale** | Fast resize+sharpen or AI (ESRGAN slim/medium, 2×/4×) on photos you pick; queue photos from Search/Blurry; download singly or as ZIP |
| **Smart links** | Every "rescan / not scanned yet" message links to and highlights the exact control to fix it |
| **Faster, background scans** | Unchanged files are skipped on rescan (path+size+date); hashing/decoding runs in background worker threads; pause, or stop and keep progress; progress pill follows you across pages |
| **Album copies counted once** | Takeout's repeated album copies inside one account no longer inflate counts or "reclaimable" space |
| **Savings** | Year plan shows which accounts could drop to a smaller tier or the free 15 GB, using prices you enter |
| **Quota breakdown** | Per-account bar: photos / videos / other (Gmail, Drive, unscanned) |
| **Reminders** | Download a .ics with sign-in, rescan and yearly-review reminders |
| **Memories** | On this day (exact or ±N days) and a year-in-review with a sharpest-photo mosaic |
| **Export** | CSV index/duplicates, JSON backup & restore |

## Limits
- Similar-photo matching covers JPEG/PNG/WebP/GIF/BMP; videos and HEIC are exact-match only.
- Face grouping and AI upscaling load bundled models over HTTP, so use the hosted site or a local web server (`python3 -m http.server`), not a raw `file://` open. Face grouping was only tried on a few sample photos.
- AI upscaling invents plausible detail and is slow on big photos; results are saved to your computer and uploaded as new photos.
- Last sign-in and storage figures are manual entries.
- Very large libraries may take a while to hash; use Cancel to stop a scan safely.


## Version 1.0.0

See [CHANGELOG.md](CHANGELOG.md), [docs/USER-GUIDE.md](docs/USER-GUIDE.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Tests: `pip install pillow && npm install && npx playwright install chromium && npm test`.
