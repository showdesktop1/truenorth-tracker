// Turns a chain file from export_chain.py (format v1) into the shared files the page loads:
//   data/manifest.json        what exists and how new it is
//   data/chain-0000.json ...  one file per 5,000 blocks, each with its own address list
//
// Usage: node tools/make-shards.js <chain-export.json> [output folder, default data]
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SHARD = 5000;
const [, , input, outDir = "data"] = process.argv;
if (!input) { console.error("Usage: node tools/make-shards.js <chain-export.json> [output folder]"); process.exit(1); }

const d = JSON.parse(fs.readFileSync(input, "utf8"));
if (d.v !== 1 || !Array.isArray(d.txs) || !Array.isArray(d.addrs)) throw new Error("not a chain file from export_chain.py");

// A transaction is [height, time, txid, isCoinbase, inputs, outputs]; inputs and outputs are [addressIndex, miettes].
const groups = new Map();
for (const t of d.txs) {
  const k = Math.floor(t[0] / SHARD);
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(t);
}

fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (/^chain-\d+\.json$/.test(f)) fs.unlinkSync(path.join(outDir, f));

const shards = [];
for (const k of [...groups.keys()].sort((a, b) => a - b)) {
  const txs = groups.get(k), addrs = [], idx = new Map();
  const ai = old => {
    if (old < 0) return -1;
    const a = d.addrs[old];
    let i = idx.get(a);
    if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); }
    return i;
  };
  const out = txs.map(t => [t[0], t[1], t[2], t[3], t[4].map(x => [ai(x[0]), x[1]]), t[5].map(x => [ai(x[0]), x[1]])]);
  const body = JSON.stringify({ v: 2, from: k * SHARD, to: k * SHARD + SHARD - 1, addrs, txs: out });
  const file = "chain-" + String(k).padStart(4, "0") + ".json";
  fs.writeFileSync(path.join(outDir, file), body);
  shards.push({
    file,
    from: k * SHARD,
    to: k * SHARD + SHARD - 1,
    txs: out.length,
    bytes: Buffer.byteLength(body),
    hash: crypto.createHash("sha256").update(body).digest("hex").slice(0, 12),
    complete: d.tip >= k * SHARD + SHARD - 1
  });
}

let oldTags = null;
try { oldTags = JSON.parse(fs.readFileSync(path.join(outDir, "manifest.json"), "utf8")).tags || null; } catch (e) { /* none yet */ }
const manifest = { v: 2, tip: d.tip, tipHash: d.tipHash || null, generated: d.generated || null, shardSize: SHARD, shards };
if (oldTags) manifest.tags = oldTags;
fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
console.log("tip " + d.tip + ", " + d.txs.length + " transactions, " + shards.length + " files, " +
  (shards.reduce((s, x) => s + x.bytes, 0) / 1e6).toFixed(2) + " MB in total");
