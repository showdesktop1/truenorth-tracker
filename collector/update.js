// Adds new blocks to the shared files in data/ by reading them from the Electrum server.
//   node collector/update.js [--data data] [--url wss://electrum.tnexplore.com] [--max 400] [--minutes 10]
// Safe to run again and again: it re-reads the last 10 blocks each time (in case of a small reorg),
// and it only touches the files that hold those blocks, so older files and their hashes stay the same.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const lib = require("./lib.js");

const SHARD = 5000, REREAD = 10;

const sha256d = b => crypto.createHash("sha256").update(crypto.createHash("sha256").update(b).digest()).digest();
const headerHash = hex => Buffer.from(sha256d(Buffer.from(hex.slice(0, 160), "hex"))).reverse().toString("hex");
const prevHash = hex => Buffer.from(hex.slice(8, 72), "hex").reverse().toString("hex");
const sha12 = s => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);

// The readable part of a coinbase script, the same way tools/export_tags.py writes it.
function tagText(hex) {
  const runs = Buffer.from(hex || "", "hex").toString("latin1").match(/[\x20-\x7e]{4,}/g) || [];
  return runs.map(r => r.trim()).join(" ");
}

function readShard(dir, s) {
  const d = JSON.parse(fs.readFileSync(path.join(dir, s.file), "utf8"));
  return d.txs.map(t => [t[0], t[1], t[2], t[3],
    t[4].map(x => [x[0] < 0 ? null : d.addrs[x[0]], x[1]]),
    t[5].map(x => [x[0] < 0 ? null : d.addrs[x[0]], x[1]])]);
}

// Replaces everything from block blocks[0].h onward with the given blocks. blocks come from lib.fetchBlock.
function mergeBlocks(dir, blocks, tipHash) {
  const mf = path.join(dir, "manifest.json"), m = JSON.parse(fs.readFileSync(mf, "utf8"));
  const start = blocks[0].h, last = blocks[blocks.length - 1].h;
  if (start > m.tip + 1) throw new Error("gap: data ends at " + m.tip + " but new blocks start at " + start);
  const k0 = Math.floor(start / SHARD);

  let txs = [];
  for (const s of m.shards) if (s.to >= k0 * SHARD) txs = txs.concat(readShard(dir, s));
  txs = txs.filter(t => t[0] < start);
  for (const b of blocks) for (const t of b.txs) {
    txs.push([b.h, b.time, t.id, t.cb ? 1 : 0,
      t.ins.map(x => [x.a || null, x.v]),
      t.outs.filter(x => !(x.a == null && x.v === 0)).map(x => [x.a || null, x.v])]);
  }

  const groups = new Map();
  for (const t of txs) { const k = Math.floor(t[0] / SHARD); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
  const kept = m.shards.filter(s => s.to < k0 * SHARD);
  const fresh = [];
  for (const k of [...groups.keys()].sort((a, b) => a - b)) {
    const addrs = [], idx = new Map();
    const ai = a => { if (a == null) return -1; let i = idx.get(a); if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); } return i; };
    const out = groups.get(k).map(t => [t[0], t[1], t[2], t[3], t[4].map(x => [ai(x[0]), x[1]]), t[5].map(x => [ai(x[0]), x[1]])]);
    const file = "chain-" + String(k).padStart(4, "0") + ".json";
    const body = JSON.stringify({ v: 2, from: k * SHARD, to: k * SHARD + SHARD - 1, addrs, txs: out });
    fs.writeFileSync(path.join(dir, file), body);
    fresh.push({ file, from: k * SHARD, to: k * SHARD + SHARD - 1, txs: out.length, bytes: Buffer.byteLength(body), hash: sha12(body), complete: last >= k * SHARD + SHARD - 1 });
  }

  // reward tags: only blocks that have one are stored
  let tags = {};
  try { tags = JSON.parse(fs.readFileSync(path.join(dir, "tags.json"), "utf8")).tags || {}; } catch (e) { /* none yet */ }
  for (const h of Object.keys(tags)) if (Number(h) >= start) delete tags[h];
  for (const b of blocks) { const t = tagText(b.coinbase); if (t) tags[b.h] = t; }
  const tbody = JSON.stringify({ v: 1, tip: last, tags });
  fs.writeFileSync(path.join(dir, "tags.json"), tbody);

  const mn = {
    v: 2, tip: last, tipHash, generated: Math.floor(Date.now() / 1000), shardSize: SHARD,
    shards: kept.concat(fresh),
    tags: { file: "tags.json", tip: last, bytes: Buffer.byteLength(tbody), hash: sha12(tbody) }
  };
  if (m.poolsite) mn.poolsite = m.poolsite; // written by collector/poolsite.js
  fs.writeFileSync(mf, JSON.stringify(mn, null, 1) + "\n");
  return mn;
}

// Two public servers read the same chain; the second one is only used when the first cannot be reached or fails.
const SERVERS = ["wss://electrum.tnexplore.com", "wss://pool.polarka.org:50004"];
async function main() {
  const args = process.argv.slice(2), opt = n => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
  const list = opt("url") ? [opt("url")] : SERVERS;
  let last;
  for (const url of list) {
    try { await readFrom(url, opt); return; }
    catch (e) { last = e; console.log("Server " + url + " failed: " + (e && e.message || e) + (url !== list[list.length - 1] ? "; trying the next server" : "")); }
  }
  throw last;
}
async function readFrom(url, opt) {
  const dir = opt("data") || "data";
  const maxBlocks = Number(opt("max")) || 400, deadline = Date.now() + (Number(opt("minutes")) || 10) * 60000;
  const m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));

  console.log("Reading from " + url);
  const c = await lib.connect(url, { client: "truenorth-tracker-updater" });
  try {
    const top = (await c.call("blockchain.headers.subscribe", [])).height;
    let start = Math.max(1, m.tip - REREAD + 1);
    // the newest block we already have must still be on the server's chain, otherwise go further back
    if (m.tipHash) {
      const h = headerHash(await c.call("blockchain.block.header", [m.tip]));
      if (h !== m.tipHash) { start = Math.max(1, m.tip - 200); console.log("The newest stored block is no longer on the chain; re-reading from block " + start); }
    }
    if (top <= m.tip && start === Math.max(1, m.tip - REREAD + 1)) { console.log("Already up to date at block " + m.tip); return; }
    const end = Math.min(top, start + maxBlocks - 1);
    console.log("Reading blocks " + start + " to " + end + " (server is at " + top + ")");

    const hdrs = [];
    for (let h = start; h <= end; h += 500) hdrs.push(...await lib.getHeaders(c, h, Math.min(500, end - h + 1)));
    const prev = start > 1 ? headerHash(await c.call("blockchain.block.header", [start - 1])) : null;
    if (prev && prevHash(hdrs[0]) !== prev) throw new Error("block " + start + " does not follow block " + (start - 1));

    // The server slows a busy connection down (and drops one that asks for too much), so a few blocks are read at a time; one after the other took about 2.5 seconds a block. If the server cuts the connection off, the blocks already read are kept.
    const ctx = { cache: new Map() }, blocks = [], WAVE = 6, PAR = 3;
    for (let i = 1; i < hdrs.length; i++) if (prevHash(hdrs[i]) !== headerHash(hdrs[i - 1])) throw new Error("block " + (start + i) + " does not follow the one before it");
    for (let i = 0; i < hdrs.length; i += WAVE) {
      if (Date.now() > deadline) { console.log("Time is up; keeping the " + blocks.length + " blocks read so far"); break; }
      const idx = Array.from({ length: Math.min(WAVE, hdrs.length - i) }, (_, j) => i + j);
      try { blocks.push(...await lib.mapLimit(idx, PAR, k => lib.fetchBlock(c, start + k, ctx, hdrs[k]))); }
      catch (e) { console.log("The server stopped answering (" + e.message + "); keeping the " + blocks.length + " blocks read so far"); break; }
    }
    if (!blocks.length) return;
    const lastH = blocks[blocks.length - 1].h, tipHash = headerHash(hdrs[blocks.length - 1]);
    const mn = mergeBlocks(dir, blocks, tipHash);
    console.log("Now at block " + mn.tip + " (" + blocks.length + " blocks read, " + blocks.reduce((n, b) => n + b.txs.length, 0) + " transactions)");
  } finally { c.close(); }
}

module.exports = { mergeBlocks, tagText, headerHash, prevHash };
if (require.main === module) main().then(() => process.exit(0), e => { console.error("Failed: " + (e && e.message || e)); process.exit(1); });
