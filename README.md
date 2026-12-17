# Photo Hub

A local, in-browser tool to answer three questions about family photos spread over several Google accounts:

1. **Which year and occasion** is in which account?
2. **How much space is left** in each account?
3. **Which photos are duplicated**, within and across accounts?

Nothing is uploaded: the page reads your files locally and stores only an index (names, dates, sizes, hashes) in your browser.

## Why Takeout and not Google login?
Since March 2025 the Google Photos API only exposes photos an app uploaded itself, so existing libraries can't be listed by login. Use [Google Takeout](https://takeout.google.com) (Google Photos) per account instead.

## Use
1. For each Google account, export Google Photos via Takeout and unzip it.
2. Open `index.html` in Chrome or Edge (no server or install needed).
3. Add each account, type its storage (Google gives no way to read it without login), click **Scan folder** and pick the unzipped folder.
4. Browse **Storage**, **Year × Occasion** and **Duplicates**; export CSVs.

## Notes
- Occasion = Takeout album name; "Photos from YYYY" folders count as no album.
- Dates: Takeout JSON `photoTakenTime`, else date in file name, else file modified time.
- Duplicates are exact matches (SHA-256 of content; very large videos use head/middle/tail sampling). The suggested "keep" copy is the one in a named album, else in the account with most free space.

## Ideas for later
Near-duplicate detection, face grouping, consolidation export, Takeout .zip reading.
