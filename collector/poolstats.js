// Keeps a small shared copy of what the Polarka and AriaPool websites say (pool totals, recent blocks, recent payouts and the
// details of the miners they have paid lately) in data/poolstats.json, so visitors do not each read those sites.
// Their sites only let their own pages read them from a browser, so this runs here, on the server, with the 5-minute update.
//   node collector/poolstats.js [--data data]
"use strict";
const fs = require("fs");
const path = require("path");

const POLARKA = "https://pool.polarka.org/v1/";
const ARIA = "https://pool.ariabrain.com/north-api/";
const IRON = "https://ironpoolmining.com/";
const MHAVEN = "https://theminershaven.org/api/", MHID = "truenorth-pplns", MHSOLO = "truenorth-solo";
const POLARKA_MAIN = "north1z69c9luhsqcglz5w7lhv8szt6wr47z4crczdzmkc0k0qdw4k5hpjq4efs28";
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, f) {
  for (let a = 0; ; a++) {
    try {
      const r = await (f || fetch)(url, { headers: { accept: "application/json" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) { if (a >= 2) return null; await sleep(600 * (a + 1)); }
  }
}
function load(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return null; } }

// The newest chain files: each pool's recent payouts (to whom the pool's main address sent coins in the last few days)
function recent(dir, days) {
  const m = load(path.join(dir, "manifest.json")), tags = (load(path.join(dir, "tags.json")) || {}).tags || {};
  const out = { coin: {}, pay: {} };
  if (!m || !m.shards) return out;
  const cut = Math.floor(Date.now() / 1000) - days * 86400;
  for (const sh of m.shards.slice(-2)) {
    const d = load(path.join(dir, sh.file)); if (!d) continue;
    for (const t of d.txs) {
      if (t[1] < cut) continue;
      if (t[3]) { // block reward: remember who received the biggest output of a block with a pool's tag
        const tag = String(tags[t[0]] || "").toLowerCase(); if (!tag) continue;
        const big = t[5].reduce((b, x) => (!b || x[1] > b[1]) ? x : b, null);
        if (big && big[0] >= 0) { const a = d.addrs[big[0]]; (out.coin[tag] = out.coin[tag] || {})[a] = (out.coin[tag][a] || 0) + 1; }
        continue;
      }
      const ins = new Set(t[4].filter(x => x[0] >= 0).map(x => d.addrs[x[0]]));
      for (const [ai, v] of t[5]) {
        if (ai < 0) continue; const a = d.addrs[ai];
        if (ins.has(a)) continue;
        for (const from of ins) (out.pay[from] = out.pay[from] || new Map()).set(a, t[1]);
      }
    }
  }
  return out;
}
const top = o => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).map(x => x[0])[0];

async function run(dir, f) {
  const now = Math.floor(Date.now() / 1000), file = path.join(dir, "poolstats.json"), old = load(file) || {};
  const out = { v: 1, generated: now, polarka: old.polarka || null, ariapool: old.ariapool || null, ironpool: old.ironpool || null, minershaven: old.minershaven || null, miners: old.miners || { polarka: {}, ariapool: {} } };

  const [ps, pp, pb] = await Promise.all([get(POLARKA + "stats", f), get(POLARKA + "pool", f), get(POLARKA + "blocks", f)]);
  if (ps && pp) out.polarka = { stats: ps, pool: pp, blocks: ((pb && pb.blocks) || []).slice(0, 50).map(b => [b.height, b.time, b.accepted ? 1 : 0, (b.hash || "").slice(0, 8)]) };
  else console.log("polarka: could not be read, keeping the old copy");

  const [as, ab, ap] = await Promise.all([get(ARIA + "stats", f), get(ARIA + "blocks?limit=100", f), get(ARIA + "payments", f)]);
  if (as) {
    out.ariapool = {
      stats: as,
      blocks: (Array.isArray(ab) ? ab : (ab && ab.blocks) || []).slice(0, 100).map(b => [b.height, b.found_at, b.orphaned ? 2 : b.confirmed ? 1 : 0, (b.block_id || "").slice(0, 8), b.finder || "", b.worker || ""]),
      payments: ap ? { count: ap.count, total_paid: ap.total_paid, items: (ap.payments || []).slice(0, 50).map(p => [p.ts, p.amount, p.address, (p.tx || "").slice(0, 12)]) } : (old.ariapool && old.ariapool.payments) || null
    };
  } else console.log("ariapool: could not be read, keeping the old copy");

  // Every AriaPool block seen so far, kept apart from the small copy above: [height, time, status (0 pending, 1 confirmed, 2 orphaned), finder].
  // The site names the finder in short form, and the newest blocks are all it lists, so this file grows from here on.
  if (as) {
    const more = await get(ARIA + "blocks?limit=1000", f);
    const rows = Array.isArray(more) && more.length > (Array.isArray(ab) ? ab.length : 0) ? more : (Array.isArray(ab) ? ab : (ab && ab.blocks) || []);
    const bf = path.join(dir, "aria-blocks.json"), prev = load(bf) || { v: 1, items: [] }, map = new Map(prev.items.map(b => [b[0], b]));
    rows.forEach(b => { if (typeof b.height === "number") map.set(b.height, [b.height, b.found_at, b.orphaned ? 2 : b.confirmed ? 1 : 0, b.finder || ""]); });
    const body = JSON.stringify({ v: 1, items: [...map.values()].sort((x, y) => y[0] - x[0]) });
    if (!prev.items.length || JSON.stringify({ v: 1, items: prev.items }) !== body) fs.writeFileSync(bf, body);
  }

  const [is, ip, ia] = await Promise.all([get(IRON + "stats", f), get(IRON + "payments", f), get(IRON + "paid-addresses", f)]);
  if (is) out.ironpool = { stats: is, total_paid: ip && typeof ip.total_paid === "number" ? ip.total_paid : (old.ironpool && old.ironpool.total_paid), paid_addresses: Array.isArray(ia) ? ia.length : (old.ironpool && old.ironpool.paid_addresses) };
  else console.log("ironpool: could not be read, keeping the old copy");

  // Miners Haven (Miningcore pool software) runs a PPLNS pool and a SOLO pool on one address: for each, the pool, every block it found and every payment it made (the site lists them all)
  const sec = t => t ? Math.floor(Date.parse(t) / 1000) : 0;
  const mhRead = async (id, mp, prevData) => {
    const pageAll = async what => {
      const all = [];
      for (let pg = 0; pg < 20; pg++) {
        const r = await get(MHAVEN + "pools/" + id + "/" + what + "?page=" + pg + "&pageSize=1000", f);
        if (!Array.isArray(r)) return pg ? all : null;
        all.push(...r); if (r.length < 1000) break;
      }
      return all;
    };
    const [mb, mpy] = await Promise.all([pageAll("blocks"), pageAll("payments")]);
    const ps = mp.poolStats || {}, ns = mp.networkStats || {}, pc = mp.paymentProcessing || {};
    return {
      pool: { address: mp.address, fee: mp.poolFeePercent, scheme: pc.payoutScheme, min: pc.minimumPayment, factor: (pc.payoutSchemeConfig || {}).factor, paid: mp.totalPaid, blocks: mp.totalBlocks, confirmed: mp.totalConfirmedBlocks, pending: mp.totalPendingBlocks, effort: mp.poolEffort, lastBlock: sec(mp.lastPoolBlockTime), reward: mp.blockReward, hashrate: ps.poolHashrate, miners: ps.connectedMiners, sps: ps.sharesPerSecond, netHashrate: ns.networkHashrate, netDifficulty: ns.networkDifficulty, height: ns.blockHeight, peers: ns.connectedPeers, ports: Object.entries(mp.ports || {}).map(([n, v]) => [n, v.name]) },
      blocks: (mb || (prevData && prevData.blocks) || []).map(b => Array.isArray(b) ? b : [b.blockHeight, sec(b.created), b.status === "confirmed" ? 1 : b.status === "orphaned" ? 2 : 0, b.miner || "", b.reward, b.effort]),
      pays: (mpy || (prevData && prevData.pays) || []).map(x => Array.isArray(x) ? x : [x.transactionConfirmationData, sec(x.created), x.address, x.amount])
    };
  };
  const mpools = await get(MHAVEN + "pools", f);
  const mp = mpools && (mpools.pools || []).find(x => x.id === MHID), ms = mpools && (mpools.pools || []).find(x => x.id === MHSOLO);
  if (mp) {
    out.minershaven = await mhRead(MHID, mp, old.minershaven);
    out.minershaven.solo = ms ? await mhRead(MHSOLO, ms, old.minershaven && old.minershaven.solo) : (old.minershaven && old.minershaven.solo) || null;
  } else console.log("minershaven: could not be read, keeping the old copy");

  // the miners each pool has paid in the last 3 days (their own pages would need an address typed in)
  const rec = recent(dir, 3);
  const ariaMain = (old.mains && old.mains.ariapool) || top(rec.coin[Object.keys(rec.coin).find(k => k.includes("ariapool")) || ""]);
  out.mains = { polarka: POLARKA_MAIN, ariapool: ariaMain || null };
  const list = (main, n, r = rec) => main && r.pay[main] ? [...r.pay[main].entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]) : [];
  // AriaPool: everyone paid in the last 7 days (up to 200 addresses), not only the top 30 of the last 3 days
  const pol = list(POLARKA_MAIN, 30), ari = list(ariaMain, 200, recent(dir, 7));
  const miners = { polarka: {}, ariapool: {} };
  const read = async (addrs, url, keep, dest, prev) => {
    for (let i = 0; i < addrs.length; i += 4) {
      await Promise.all(addrs.slice(i, i + 4).map(async a => {
        const j = await get(url + encodeURIComponent(a), f);
        if (!j || typeof j !== "object") { if (prev && prev[a]) dest[a] = prev[a]; return; }
        const o = { at: now }; keep.forEach(k => { if (j[k] !== undefined && j[k] !== null) o[k] = j[k]; }); dest[a] = o;
      }));
      await sleep(120);
    }
  };
  await read(pol, POLARKA + "account?address=", ["shares", "earned", "paid", "on_the_way", "owed", "pays_from"], miners.polarka, out.miners.polarka);
  await read(ari, ARIA + "wallet/", ["active_workers", "hashrate", "balance", "immature", "total_paid", "payments", "last_share_at", "last_paid_at", "last_paid_amount", "shares_24h", "work_24h"], miners.ariapool, out.miners.ariapool);
  // Miners Haven: every address either pool has paid or credited a block to, and whoever is mining on it now
  miners.minershaven = {}; miners.minershavensolo = {};
  const mhMiners = async (id, data, dest, prev) => {
    const act = await get(MHAVEN + "pools/" + id + "/miners?page=0&pageSize=100", f), aa = a => a.miner || a.address;
    const set = new Set([...(data.pays || []).map(x => x[2]), ...(data.blocks || []).map(x => x[3]), ...(Array.isArray(act) ? act.map(aa) : [])].filter(Boolean));
    const addrs = [...set].slice(0, 200);
    for (let i = 0; i < addrs.length; i += 4) {
      await Promise.all(addrs.slice(i, i + 4).map(async a => {
        const j = await get(MHAVEN + "pools/" + id + "/miners/" + encodeURIComponent(a) + "?perfMode=Day", f);
        if (!j || typeof j !== "object") { if (prev && prev[a]) dest[a] = prev[a]; return; }
        const smp = Array.isArray(j.performanceSamples) ? j.performanceSamples : [], last = smp[smp.length - 1];
        const ws = last && last.workers ? Object.values(last.workers) : [];
        const fresh = last && sec(last.created) > now - 900;
        const live = Array.isArray(act) ? act.find(x => aa(x) === a) : null;
        dest[a] = { at: now, pend: j.pendingBalance, paid: j.totalPaid, today: j.todayPaid, shares: j.pendingShares, effort: j.minerEffort, lastPay: sec(j.lastPayment), blocks: j.totalConfirmedBlocks, workers: fresh ? ws.length : (live ? 1 : 0), hr: fresh ? ws.reduce((t, w) => t + (w.hashrate || 0), 0) : (live ? live.hashrate : 0) };
      }));
      await sleep(120);
    }
  };
  if (out.minershaven) {
    await mhMiners(MHID, out.minershaven, miners.minershaven, (old.miners || {}).minershaven);
    if (out.minershaven.solo) await mhMiners(MHSOLO, out.minershaven.solo, miners.minershavensolo, (old.miners || {}).minershavensolo);
  }
  out.miners = miners;

  const same = JSON.stringify(Object.assign({}, out, { generated: 0 })) === JSON.stringify(Object.assign({}, old, { generated: 0 }));
  if (!same) fs.writeFileSync(file, JSON.stringify(out));
  console.log("pool sites: polarka " + (out.polarka ? "ok" : "none") + ", ariapool " + (out.ariapool ? "ok" : "none") + ", minershaven " + (out.minershaven ? "ok" : "none") + ", miners " + Object.keys(miners.polarka).length + "+" + Object.keys(miners.ariapool).length);
}

module.exports = { run };
if (require.main === module) {
  const i = process.argv.indexOf("--data");
  run(i >= 0 ? process.argv[i + 1] : "data").then(() => process.exit(0), e => { console.error("Failed: " + (e && e.message || e)); process.exit(1); });
}
