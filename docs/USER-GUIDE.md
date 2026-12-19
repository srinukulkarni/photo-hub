# User guide

1. Open the site (https://srinukulkarni.github.io/photo-hub/) – or run `npm run serve` and open http://localhost:8123.
2. **Accounts → Add account**, then enter total/used storage and last sign-in (Google does not share these; type them in).
3. For each Google account request a Takeout export (Google Photos only) at takeout.google.com, download it, and choose **Scan folder** or **Scan .zip**.
4. Review Overview, Timeline, Duplicates, Cleanup and Year plan. Deleting is always done by you inside Google Photos using the lists/links the app produces.
5. Use **Backup & data → Save backup to a file** regularly; browsers can clear site data.

Photos with no date in Takeout are listed as **Undated**. If your export kept the original modified times, enable *Trust file modified dates* in the scan options.
