// Keeps a shared copy of IronPool's block and payment history in data/, so visitors do not each read hundreds of pages
// from the pool's website. Run after collector/update.js:   node collector/poolsite.js [--data data]
// First run reads every page; later runs only re-read the newest pages, because older history does not change.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const BASE = "https://ironpoolmining.com/history/";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha12 = s => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);

async function page(kind, n, f) {
  for (let a = 0; ; a++) {
    try {
      const r = await (f || fetch)(BASE + kind + "?page=" + n, { headers: { accept: "application/json" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (!j || !Array.isArray(j.items)) throw new Error("unexpected answer");
      return j;
    } catch (e) { if (a >= 3) throw new Error(kind + " page " + n + ": " + e.message); await sleep(800 * (a + 1)); }
  }
}

// Reads pages 1..last (all pages when full). Returns every item read, newest first.
async function read(kind, full, newest, f) {
  const first = await page(kind, 1, f), out = first.items.slice(), pages = first.pages || 1;
  const last = full ? pages : Math.min(pages, newest);
  for (let n = 2; n <= last; n += 4) {
    const wave = await Promise.all(Array.from({ length: Math.min(4, last - n + 1) }, (_, k) => page(kind, n + k, f)));
    wave.forEach(w => out.push(...w.items));
    await sleep(200);
  }
  return out;
}

function load(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return null; } }

async function run(dir, f) {
  const mf = path.join(dir, "manifest.json"), m = JSON.parse(fs.readFileSync(mf, "utf8"));
  m.poolsite = m.poolsite || {};
  const now = Math.floor(Date.now() / 1000);

  // blocks: only blocks the pool accepted matter. height -> [time, address, first 8 of the hash]
  {
    const file = path.join(dir, "ironpool-blocks.json"), old = load(file), map = new Map();
    if (old) old.items.forEach(([h, t, ai, h8]) => map.set(h, [t, old.addrs[ai], h8]));
    const items = await read("blocks", !old, 4, f);
    for (const b of items) {
      if (!b || typeof b.height !== "number" || typeof b.time !== "number" || !b.address) continue;
      const h8 = (b.block_hash || "").slice(0, 8), o = map.get(b.height);
      if (b.result === "accepted") map.set(b.height, [Math.floor(b.time), b.address, h8]);
      else if ((b.result === "orphaned" || b.result === "stale") && o && o[2] === h8) map.delete(b.height);
    }
    const addrs = [], idx = new Map(), ai = a => { let i = idx.get(a); if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); } return i; };
    const rows = [...map.entries()].sort((a, b) => a[0] - b[0]).map(([h, v]) => [h, v[0], ai(v[1]), v[2]]);
    const body = JSON.stringify({ v: 1, addrs, items: rows });
    if (!old || JSON.stringify({ v: 1, addrs: old.addrs, items: old.items }) !== body) fs.writeFileSync(file, body);
    m.poolsite.blocks = { file: "ironpool-blocks.json", count: rows.length, bytes: Buffer.byteLength(body), hash: sha12(body) };
    console.log("blocks: " + rows.length + " accepted");
  }

  // payments: never change once made. txid -> [time, recipients]
  {
    const file = path.join(dir, "ironpool-pays.json"), old = load(file), map = new Map();
    if (old) old.items.forEach(([id, t, rec]) => map.set(id, [t, rec.map(([ai, v]) => [old.addrs[ai], v])]));
    const items = await read("payments", !old, 2, f);
    for (const p of items) {
      if (!p || typeof p.txid !== "string" || typeof p.time !== "number" || !Array.isArray(p.recipients)) continue;
      map.set(p.txid, [p.time, p.recipients.filter(r => r && r.address && typeof r.amount === "number").map(r => [r.address, r.amount])]);
    }
    const addrs = [], idx = new Map(), ai = a => { let i = idx.get(a); if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); } return i; };
    const rows = [...map.entries()].sort((a, b) => a[1][0] - b[1][0]).map(([id, v]) => [id, v[0], v[1].map(([a, x]) => [ai(a), x])]);
    const body = JSON.stringify({ v: 1, addrs, items: rows });
    if (!old || JSON.stringify({ v: 1, addrs: old.addrs, items: old.items }) !== body) fs.writeFileSync(file, body);
    m.poolsite.pays = { file: "ironpool-pays.json", count: rows.length, bytes: Buffer.byteLength(body), hash: sha12(body) };
    console.log("payments: " + rows.length);
  }
  fs.writeFileSync(mf, JSON.stringify(m, null, 1) + "\n");
}

module.exports = { run };
if (require.main === module) {
  const i = process.argv.indexOf("--data");
  run(i >= 0 ? process.argv[i + 1] : "data").then(() => process.exit(0), e => { console.error("Failed: " + (e && e.message || e)); process.exit(1); });
}
