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
| **Export** | CSV index/duplicates, JSON backup & restore |

## Limits
- Similar-photo matching covers JPEG/PNG/WebP/GIF/BMP; videos and HEIC are exact-match only.
- Face grouping needs internet for the first model download and has not been validated on real family photos.
- Last sign-in and storage figures are manual entries.
- Very large libraries may take a while to hash; use Cancel to stop a scan safely.
