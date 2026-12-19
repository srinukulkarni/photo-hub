# Changelog

## 1.0.0 – baseline
- Takeout folder/.zip scanning with date, album and exact/similar duplicate detection; album copies counted once; incremental rescans.
- Dashboard, per-account quota breakdown, timeline and coverage heat-map, search, memories, cleanup (blurry, junk, largest), year plan, consolidation script, plan savings, reminders (.ics).
- People timeline (on-device face recognition), photo upscaling (fast / AI), background scan workers with pause/stop.
- **New in 1.0:** per-account storage records and a persistent-storage request (shown on *Backup & data*); files without a reliable date shown as "Undated" instead of using file modified time (optional switch); `-edited` copies not counted as extra photos; video thumbnails; getting-started checklist; installable offline PWA; keyboard/screen-reader and colour-contrast fixes (axe: no serious issues on the main views); phone layout; end-to-end tests and CI.

## Known limits
- Index is only as good as the Takeout you provide; Google Photos API cannot list or delete existing photos.
- Very large libraries (hundreds of thousands of photos) compute similar-photo groups and people clusters on the main thread and may pause the page briefly.
- Face detection and AI upscaling need http(s) hosting (GitHub Pages or `python3 -m http.server`), not `file://`.
- Never validated against a real 9Drive instance or a real Takeout from a live account.
