// Keeps a shared copy of IronPool's block and payment history in data/, so visitors do not each read hundreds of pages
// from the pool's website. Run after collector/update.js:   node collector/poolsite.js [--data data]
// First run reads every page; later runs only re-read the newest pages, because older history does not change.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const BASE = "https://ironpoolmining.com/history/";
const WALLET = "https://ironpoolmining.com/wallet/";
const POOL = "north1zsvmulyjwha9lwg0myy06nfzyqxdmw54udceh8r7udxngp7pekxssrvrmd6"; // IronPool main address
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
    const file = path.join(dir, "ironpool-blocks.json"), old = load(file), map = new Map(), stl = new Map();
    if (old) old.items.forEach(([h, t, ai, h8]) => map.set(h, [t, old.addrs[ai], h8]));
    if (old && old.stale) old.stale.forEach(([h, t, ai, h8]) => stl.set(h, [t, old.addrs[ai], h8]));
    const items = await read("blocks", !old, 4, f);
    { // what the block page says, so a change in its wording shows in the run log
      const by = {}; items.forEach(b => { const r = String(b && b.result); const x = by[r] || (by[r] = { n: 0, top: 0 }); x.n++; if (b && b.height > x.top) x.top = b.height; });
      console.log("IronPool block page: " + items.length + " items read; by result " + JSON.stringify(by));
    { // do the blocks the page calls stale appear in the chain with their finder paid by the coinbase?
      try {
        const mf = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")), st = items.filter(b => b && b.result === "stale" && typeof b.height === "number"), want = new Set(st.map(b => b.height)), cb = new Map();
        for (const sh of mf.shards) { const d = JSON.parse(fs.readFileSync(path.join(dir, sh.file), "utf8")); for (const t of d.txs) if (t[3] && want.has(t[0])) cb.set(t[0], { time: t[1], to: t[5].map(x => d.addrs[x[0]]).filter(Boolean) }); }
        let paid = 0, none = 0, other = 0; const lines = [];
        for (const b of st) { const c = cb.get(b.height); if (!c) { none++; continue; } if (c.to.includes(b.address)) paid++; else other++; if (lines.length < 6) lines.push(b.height + " page t=" + Math.floor(b.time) + " chain t=" + c.time + " paid " + c.to.length + " addresses, finder " + (c.to.includes(b.address) ? "included" : "NOT included")); }
        console.log("IronPool stale-labelled blocks: " + st.length + "; on the chain with the finder in the coinbase: " + paid + ", with others only: " + other + ", not on the chain copy yet: " + none);
        lines.forEach(l => console.log("  " + l));
      } catch (e) { console.log("stale check failed: " + e.message); }
    }
      if (items[0]) console.log("IronPool newest item fields: " + Object.keys(items[0]).join(",") + " | " + JSON.stringify(items[0]).slice(0, 400));
    }
    for (const b of items) {
      if (!b || typeof b.height !== "number" || typeof b.time !== "number" || !b.address) continue;
      const h8 = (b.block_hash || "").slice(0, 8), o = map.get(b.height);
      // Since the pool pays from the chain it calls most of its blocks "stale". They are kept apart: the site counts one only when the chain shows its finder paid in that block's coinbase.
      if (b.result === "stale") stl.set(b.height, [Math.floor(b.time), b.address, h8]);
      else stl.delete(b.height);
      if (b.result === "accepted") map.set(b.height, [Math.floor(b.time), b.address, h8]);
      else if ((b.result === "orphaned" || b.result === "stale") && o && o[2] === h8) map.delete(b.height);
    }
    const addrs = [], idx = new Map(), ai = a => { let i = idx.get(a); if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); } return i; };
    const rows = [...map.entries()].sort((a, b) => a[0] - b[0]).map(([h, v]) => [h, v[0], ai(v[1]), v[2]]);
    const srows = [...stl.entries()].filter(([h]) => !map.has(h)).sort((a, b) => a[0] - b[0]).map(([h, v]) => [h, v[0], ai(v[1]), v[2]]);
    const body = JSON.stringify({ v: 1, addrs, items: rows, stale: srows });
    if (!old || JSON.stringify({ v: 1, addrs: old.addrs, items: old.items, stale: old.stale || [] }) !== JSON.stringify({ v: 1, addrs, items: rows, stale: srows }) || old.addrs.length !== addrs.length) fs.writeFileSync(file, body);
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
  // each miner's pool details (pending balance, shares, total paid): the pool now pays from the chain, so these barely change.
  // Read once a day, for every address the pool has paid or credited.
  {
    const file = path.join(dir, "ironpool-wallets.json"), old = load(file), cur = m.poolsite.wallets;
    if (!old || !cur || now - (old.generated || 0) > 20 * 3600) {
      const addrs = new Set();
      for (const f2 of ["ironpool-pays.json", "ironpool-blocks.json"]) { const d = load(path.join(dir, f2)); if (d) d.addrs.forEach(a => addrs.add(a)); }
      // everyone the pool's main address has paid, by the same rule the page uses (change and fee-wallet outputs left out)
      const pay = [], fund = new Set();
      for (const sh of m.shards) {
        const d = load(path.join(dir, sh.file)); if (!d) continue;
        for (const t of d.txs) {
          if (t[3] || !t[4].some(x => x[0] >= 0 && d.addrs[x[0]] === POOL)) continue;
          pay.push([t[4].map(x => [x[0] < 0 ? null : d.addrs[x[0]], x[1]]), t[5].map(x => [x[0] < 0 ? null : d.addrs[x[0]], x[1]])]);
        }
      }
      pay.forEach(([ins]) => ins.forEach(x => { if (x[0] && x[0] !== POOL) fund.add(x[0]); }));
      for (const [ins, outs] of pay) {
        const fe = ins.reduce((t, x) => t + x[1], 0) - outs.reduce((t, x) => t + x[1], 0);
        const other = ins.filter(x => x[0] !== POOL).reduce((t, x) => t + x[1], 0), change = other ? other - fe : null;
        const inSet = new Set(ins.map(x => x[0]));
        for (const [a, v] of outs) {
          if (!a || inSet.has(a) || fund.has(a)) continue;
          if (change !== null && Math.abs(v - change) <= 2) continue;
          addrs.add(a);
        }
      }
      const wallets = {}, list = [...addrs];
      for (let i = 0; i < list.length; i += 4) {
        await Promise.all(list.slice(i, i + 4).map(async a => {
          try {
            const r = await (f || fetch)(WALLET + encodeURIComponent(a), { headers: { accept: "application/json" } });
            if (!r.ok) return;
            const j = await r.json();
            if (!j || typeof j !== "object") return;
            const o = {};
            ["hashrate_hps", "share_count", "shares_since", "shares_7d", "paid_7d", "pending_balance", "total_paid"].forEach(k => { if (j[k] !== undefined) o[k] = j[k]; });
            if (j.last_payment) o.last_payment = { time: j.last_payment.time, amount: j.last_payment.amount, txid: j.last_payment.txid, height: j.last_payment.height };
            wallets[a] = o;
          } catch (e) { /* leave it out; the next daily run tries again */ }
        }));
        await sleep(150);
      }
      if (Object.keys(wallets).length) {
        const body = JSON.stringify({ v: 1, generated: now, wallets });
        fs.writeFileSync(file, body);
        m.poolsite.wallets = { file: "ironpool-wallets.json", count: Object.keys(wallets).length, generated: now, bytes: Buffer.byteLength(body), hash: sha12(body) };
        console.log("miner details: " + Object.keys(wallets).length + " of " + list.length);
      } else console.log("miner details: none could be read, keeping the old file");
    } else console.log("miner details: up to date");
  }
  fs.writeFileSync(mf, JSON.stringify(m, null, 1) + "\n");
}

module.exports = { run };
if (require.main === module) {
  const i = process.argv.indexOf("--data");
  run(i >= 0 ? process.argv[i + 1] : "data").then(() => process.exit(0), e => { console.error("Failed: " + (e && e.message || e)); process.exit(1); });
}
