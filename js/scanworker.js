"use strict";
importScripts("analyze.js");
self.onmessage = async e => {
  const m = e.data;
  if (m.ping) { self.postMessage({ ping: 1 }); return; }
  try { self.postMessage({ id: m.id, r: await processBlob(m.blob, m.img, m.thumb) }); } catch (err) { self.postMessage({ id: m.id, err: String(err && err.message || err) }); }
};
