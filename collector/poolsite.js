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

// The pool site also offers its whole history as one CSV file per kind: time_utc,status,height,block_hash,address for blocks and
// time_utc,txid,address,amount_north (one row per recipient) for payments. Returned in the same shape as the page items, newest first.
async function readCsv(kind, f) {
  const r = await (f || fetch)(BASE + kind + ".csv", { headers: { accept: "text/csv" } });
  if (!r.ok) throw new Error(kind + ".csv: HTTP " + r.status);
  const lines = (await r.text()).split(/\r?\n/).filter(Boolean), head = lines.shift().split(","), col = n => head.indexOf(n);
  const T = col("time_utc");
  if (T < 0) throw new Error(kind + ".csv: unexpected columns");
  const out = [];
  if (kind === "blocks") {
    const S = col("status"), H = col("height"), K = col("block_hash"), A = col("address");
    if (S < 0 || H < 0 || K < 0 || A < 0) throw new Error("blocks.csv: unexpected columns");
    for (const l of lines) { const c = l.split(","), t = Date.parse(c[T]) / 1000; if (t > 0) out.push({ time: t, result: c[S], height: Number(c[H]), block_hash: c[K], address: c[A] }); }
  } else {
    const X = col("txid"), A = col("address"), V = col("amount_north");
    if (X < 0 || A < 0 || V < 0) throw new Error("payments.csv: unexpected columns");
    const by = new Map();
    for (const l of lines) { const c = l.split(","), t = Date.parse(c[T]) / 1000; if (!(t > 0)) continue; let p = by.get(c[X]); if (!p) { p = { txid: c[X], time: t, recipients: [] }; by.set(c[X], p); out.push(p); } p.recipients.push({ address: c[A], amount: parseFloat(c[V]) }); }
  }
  return out;
}

// Reads pages 1..last (all pages when full). Returns every item read, newest first.
async function read(kind, full, newest, f) {
  if (full) { try { const rows = await readCsv(kind, f); if (rows.length) { console.log("IronPool " + kind + ": " + rows.length + " read from the CSV file"); return rows; } } catch (e) { console.log("IronPool " + kind + " CSV not used (" + e.message + "), reading the pages"); } }
  const first = await page(kind, 1, f), out = first.items.slice(), pages = first.pages || 1;
  const last = full ? pages : Math.min(pages, newest);
  for (let n = 2; n <= last; n += 4) {
    const wave = await Promise.all(Array.from({ length: Math.min(4, last - n + 1) }, (_, k) => page(kind, n + k, f)));
    wave.forEach(w => out.push(...w.items));
    await sleep(200);
  }
  return out;
}

function blockLogBody(map) {
  const addrs = [], idx = new Map(), ai = a => { let i = idx.get(a); if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); } return i; };
  const rows = [...map.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0] || (a[4] < b[4] ? -1 : 1)).map(([t, h, st, a, hash]) => [t, h, st, ai(a), hash]);
  return JSON.stringify({ v: 1, addrs, items: rows });
}

function load(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return null; } }

async function run(dir, f) {
  let payMap = null;
  const mf = path.join(dir, "manifest.json"), m = JSON.parse(fs.readFileSync(mf, "utf8"));
  m.poolsite = m.poolsite || {};
  const now = Math.floor(Date.now() / 1000);

  // blocks: only blocks the pool accepted matter. height -> [time, address, first 8 of the hash]
  {
    const file = path.join(dir, "ironpool-blocks.json"), old = load(file), map = new Map();
    if (old) old.items.forEach(([h, t, ai, h8]) => map.set(h, [t, old.addrs[ai], h8]));
    const items = await read("blocks", !old, 4, f);
    { // what the block page says, so a change in its wording shows in the run log
      const by = {}; items.forEach(b => { const r = String(b && b.result); const x = by[r] || (by[r] = { n: 0, top: 0 }); x.n++; if (b && b.height > x.top) x.top = b.height; });
      console.log("IronPool block page: " + items.length + " items read; by result " + JSON.stringify(by));
      if (items[0]) console.log("IronPool newest item fields: " + Object.keys(items[0]).join(",") + " | " + JSON.stringify(items[0]).slice(0, 400));
    }
    for (const b of items) {
      if (!b || typeof b.height !== "number" || typeof b.time !== "number" || !b.address) continue;
      const h8 = (b.block_hash || "").slice(0, 8), o = map.get(b.height);
      if (b.result === "accepted") map.set(b.height, [Math.floor(b.time), b.address, h8]);
      else if ((b.result === "orphaned" || b.result === "stale") && o && o[2] === h8) map.delete(b.height);
    }
    const addrs = [], idx = new Map(), ai = a => { let i = idx.get(a); if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); } return i; };
    const rows = [...map.entries()].sort((a, b) => a[0] - b[0]).map(([h, v]) => [h, v[0], ai(v[1]), v[2]]);
    const body = JSON.stringify({ v: 1, addrs, items: rows });
    if (!old || old.stale || JSON.stringify({ v: 1, addrs: old.addrs, items: old.items }) !== body) fs.writeFileSync(file, body);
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
      map.set(p.txid, [Math.floor(p.time), p.recipients.filter(r => r && r.address && typeof r.amount === "number").map(r => [r.address, r.amount])]);
    }
    const addrs = [], idx = new Map(), ai = a => { let i = idx.get(a); if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); } return i; };
    const rows = [...map.entries()].sort((a, b) => a[1][0] - b[1][0]).map(([id, v]) => [id, v[0], v[1].map(([a, x]) => [ai(a), x])]);
    const body = JSON.stringify({ v: 1, addrs, items: rows });
    if (!old || JSON.stringify({ v: 1, addrs: old.addrs, items: old.items }) !== body) fs.writeFileSync(file, body);
    m.poolsite.pays = { file: "ironpool-pays.json", count: rows.length, bytes: Buffer.byteLength(body), hash: sha12(body) };
    payMap = map;
    console.log("payments: " + rows.length);
  }

  // every block the pool site lists, whatever its result (accepted, pending, orphaned, stale): the IronPool tab's own copy.
  // key (block hash) -> [time, height, result code, address, hash]
  const ST = { accepted: 0, pending: 1, orphaned: 2, stale: 3 };
  const blockRec = b => {
    if (!b || typeof b.height !== "number" || typeof b.time !== "number" || !b.address || !(b.result in ST)) return null;
    const hash = String(b.block_hash || "");
    return [hash || b.height + "/" + b.address, [Math.floor(b.time), b.height, ST[b.result], b.address, hash]];
  };
  let logMap = null;
  {
    const file = path.join(dir, "ironpool-blocklog.json"), old = load(file), map = new Map();
    if (old) old.items.forEach(([t, h, st, ai, hash]) => map.set(hash || h + "/" + old.addrs[ai], [t, h, st, old.addrs[ai], hash]));
    const items = await read("blocks", !old, 4, f);
    for (const b of items) { const r = blockRec(b); if (r) map.set(r[0], r[1]); }
    logMap = map;
    const body = blockLogBody(map);
    if (!old || JSON.stringify({ v: 1, addrs: old.addrs, items: old.items }) !== body) fs.writeFileSync(file, body);
    m.poolsite.blocklog = { file: "ironpool-blocklog.json", count: map.size, bytes: Buffer.byteLength(body), hash: sha12(body) };
    console.log("block log: " + map.size + " blocks, all results");
  }

  // once a week (or when asked): read the pool site's whole history again and compare it with our copy. The pool site wins.
  {
    const vf = path.join(dir, "ironpool-verify.json"), ov = load(vf);
    if (process.env.IP_VERIFY || !ov || now - (ov.at || 0) > 7 * 86400 || (!ov.ok && now - (ov.at || 0) > 600)) { // after a failed check, look again after 10 minutes, then at most hourly is not needed: a clean check waits a week
      const theirB = new Map(), theirP = new Map();
      for (const b of await read("blocks", true, 0, f)) { const r = blockRec(b); if (r) theirB.set(r[0], r[1]); }
      for (const p of await read("payments", true, 0, f)) if (p && typeof p.txid === "string" && typeof p.time === "number" && Array.isArray(p.recipients)) theirP.set(p.txid, [Math.floor(p.time), p.recipients.filter(r => r && r.address && typeof r.amount === "number").map(r => [r.address, r.amount])]);
      const cmp = (ours, theirs, same) => {
        let missing = 0, extra = 0, changed = 0; const ex = [];
        for (const [k, v] of theirs) { const o = ours.get(k); if (!o) { missing++; if (ex.length < 5) ex.push("missing " + k.slice(0, 16)); } else if (!same(o, v)) { changed++; if (ex.length < 5) ex.push("differs " + k.slice(0, 16)); } }
        for (const k of ours.keys()) if (!theirs.has(k)) { extra++; if (ex.length < 5) ex.push("extra " + k.slice(0, 16)); }
        return { ours: ours.size, theirs: theirs.size, missing, extra, changed, examples: ex };
      };
      const rb = cmp(logMap, theirB, (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]);
      const pnorm = r => JSON.stringify(r.map(([x, v]) => [x, Math.round(v * 1e8)]).sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : p[1] - q[1])));
      const rp = cmp(payMap, theirP, (a, b) => Math.floor(a[0]) === Math.floor(b[0]) && pnorm(a[1]) === pnorm(b[1]));
      const ok = !(rb.missing || rb.extra || rb.changed || rp.missing || rp.extra || rp.changed);
      // where the pool site disagrees, its version wins; things only we have are kept (and counted as "extra" in the report)
      if (rb.missing || rb.changed) { const mm = new Map([...logMap, ...theirB]), bb = blockLogBody(mm); fs.writeFileSync(path.join(dir, "ironpool-blocklog.json"), bb); m.poolsite.blocklog = { file: "ironpool-blocklog.json", count: mm.size, bytes: Buffer.byteLength(bb), hash: sha12(bb) }; }
      if (rp.missing || rp.changed) {
        const mm = new Map([...payMap, ...theirP]);
        const addrs = [], idx = new Map(), ai = a => { let i = idx.get(a); if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); } return i; };
        const rows = [...mm.entries()].sort((a, b) => a[1][0] - b[1][0]).map(([id, v]) => [id, v[0], v[1].map(([a, x]) => [ai(a), x])]);
        const pb = JSON.stringify({ v: 1, addrs, items: rows });
        fs.writeFileSync(path.join(dir, "ironpool-pays.json"), pb);
        m.poolsite.pays = { file: "ironpool-pays.json", count: rows.length, bytes: Buffer.byteLength(pb), hash: sha12(pb) };
      }
      const out = { v: 1, at: now, ok, blocks: rb, pays: rp };
      const body = JSON.stringify(out);
      fs.writeFileSync(vf, body);
      m.poolsite.verify = { file: "ironpool-verify.json", at: now, ok, bytes: Buffer.byteLength(body), hash: sha12(body) };
      console.log("IronPool weekly check: " + (ok ? "our copy matches" : "DIFFERENCES FOUND (missing or changed ones fixed, extra ones kept)") + "; blocks " + JSON.stringify(rb) + "; payments " + JSON.stringify(rp));
    } else console.log("IronPool weekly check: next one in " + Math.round((7 * 86400 - (now - ov.at)) / 3600) + " hours (last " + (ov.ok ? "matched" : "found differences") + ")");
  }

  // the accepted-only file the app reads is rebuilt from the full block log, so a block missing from it (a page that moved while it was being read) comes back by itself
  {
    const lg = load(path.join(dir, "ironpool-blocklog.json")), file = path.join(dir, "ironpool-blocks.json"), old = load(file);
    if (lg) {
      const acc = new Map();
      for (const [t, h, st, ai, hash] of lg.items) if (st === 0) acc.set(h, [t, lg.addrs[ai], (hash || "").slice(0, 8)]);
      const addrs = [], idx = new Map(), ai = a => { let i = idx.get(a); if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); } return i; };
      const rows = [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([h, v]) => [h, v[0], ai(v[1]), v[2]]);
      const body = JSON.stringify({ v: 1, addrs, items: rows });
      if (!old || JSON.stringify({ v: 1, addrs: old.addrs, items: old.items }) !== body) { console.log("accepted-blocks file rebuilt from the block log: " + (old ? old.items.length : 0) + " -> " + rows.length); fs.writeFileSync(file, body); }
      m.poolsite.blocks = { file: "ironpool-blocks.json", count: rows.length, bytes: Buffer.byteLength(body), hash: sha12(body) };
    }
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
