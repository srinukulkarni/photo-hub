"use strict";
/* Per-file heavy work: SHA-256 content hash, perceptual hash, sharpness score, thumbnail.
   Used on the main thread and (via importScripts) inside js/scanworker.js. */
async function digest(blob) {
  const CH = 4 << 20; let buf = null, data;
  if (blob.size <= 48 << 20) { buf = await blob.arrayBuffer(); data = buf; }
  else { // very large video: head + middle + tail + size
    const mid = Math.floor(blob.size / 2), ps = await Promise.all([blob.slice(0, CH), blob.slice(mid, mid + CH), blob.slice(blob.size - CH)].map(b => b.arrayBuffer()));
    const sz = new TextEncoder().encode("|" + blob.size), all = new Uint8Array(CH * 3 + sz.length); let o = 0; for (const p of ps) { all.set(new Uint8Array(p), o); o += p.byteLength; } all.set(sz, o); data = all.buffer;
  }
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", data)); let s = ""; for (let i = 0; i < 10; i++) s += d[i].toString(16).padStart(2, "0");
  return { h: s + "-" + blob.size, buf };
}
async function analyze(blob, wantThumb) { // difference hash + sharpness score + small thumbnail, from one decode
  const bm = await createImageBitmap(blob, { resizeWidth: 256, resizeQuality: "high" }), W = bm.width, H = bm.height;
  const c = new OffscreenCanvas(9, 8), x = c.getContext("2d", { willReadFrequently: true });
  x.imageSmoothingQuality = "high"; x.drawImage(bm, 0, 0, 9, 8);
  const px = x.getImageData(0, 0, 9, 8).data, g = i => 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  let v = 0n; for (let r = 0; r < 8; r++) for (let q = 0; q < 8; q++) v = (v << 1n) | (g(r * 9 + q) > g(r * 9 + q + 1) ? 1n : 0n);
  // sharpness: variance of the Laplacian on the 256px-wide grayscale (low = blurry)
  const bc = new OffscreenCanvas(W, H), bx = bc.getContext("2d", { willReadFrequently: true }); bx.drawImage(bm, 0, 0);
  const d = bx.getImageData(0, 0, W, H).data, gr = new Float32Array(W * H); for (let i = 0; i < W * H; i++) gr[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  let sum = 0, sq = 0, n = 0; for (let y = 1; y < H - 1; y++) for (let xx = 1; xx < W - 1; xx++) { const k = y * W + xx, l = 4 * gr[k] - gr[k - 1] - gr[k + 1] - gr[k - W] - gr[k + W]; sum += l; sq += l * l; n++; }
  const bl = n ? Math.round((sq / n - (sum / n) ** 2) * 10) / 10 : null;
  let th = "";
  if (wantThumb) { const tw = 96, tc = new OffscreenCanvas(tw, Math.max(1, Math.round(H * tw / W))), tx = tc.getContext("2d"); tx.imageSmoothingQuality = "high"; tx.drawImage(bm, 0, 0, tc.width, tc.height); const b = await tc.convertToBlob({ type: "image/jpeg", quality: 0.6 }); th = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); }
  bm.close(); return { ph: v.toString(16).padStart(16, "0"), th, bl };
}

async function processBlob(blob, img, thumb) {
  const { h, buf } = await digest(blob), r = { h };
  if (img) { try { const a = await analyze(buf ? new Blob([buf]) : blob, thumb); r.ph = a.ph; r.th = a.th; r.bl = a.bl; } catch (e) { } }
  return r;
}
