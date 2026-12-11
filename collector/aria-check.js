// Compares AriaPool's own payment figures with the chain copy (log only).
const fs = require("fs"), path = require("path");
const dir = process.argv[2] || "data", J = f => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
const mf = J("manifest.json"), ps = J("poolstats.json"), M = ps.miners.ariapool || {}, main = ps.mains && ps.mains.ariapool;
const items = (ps.ariapool && ps.ariapool.payments && ps.ariapool.payments.items) || [];
console.log("Aria check: main " + main + "; chain tip " + mf.tip + "; poolstats generated " + new Date(ps.generated * 1000).toISOString() + "; " + Object.keys(M).length + " miners; " + items.length + " recent site payments");
const byMain = {}, byOther = {}, cb = {}, txs = new Map(); let lastT = 0, lastH = 0; const payers = {};
for (const sh of mf.shards) {
  const c = J(sh.file), A = c.addrs;
  for (const t of c.txs) {
    const [h, tm, id, isCb, ins, outs] = t; lastT = Math.max(lastT, tm); lastH = Math.max(lastH, h);
    const inA = new Set(ins.map(x => x[0] >= 0 ? A[x[0]] : null));
    const fromMain = inA.has(main);
    if (fromMain) outs.forEach(([i, v]) => { if (i >= 0 && M[A[i]]) { const a = A[i]; (byMain[a] = byMain[a] || [0, 0]); byMain[a][0] += v; byMain[a][1]++; } });
    else if (!isCb) outs.forEach(([i, v]) => { if (i >= 0 && M[A[i]] && M[A[i]].total_paid > 0) { const a = A[i]; (byOther[a] = byOther[a] || { v: 0, n: 0, from: {} }); byOther[a].v += v; byOther[a].n++; const f = [...inA].filter(Boolean).slice(0, 1)[0] || "?"; byOther[a].from[f] = (byOther[a].from[f] || 0) + 1; } });
    txs.set(id.slice(0, 12), { h, tm, fromMain, outs: outs.map(([i, v]) => [i >= 0 ? A[i] : null, v]), inFirst: [...inA][0] });
  }
}
console.log("chain copy last block " + lastH + ", last transaction " + new Date(lastT * 1000).toISOString());
let found = 0, fromMainN = 0, amountOk = 0;
for (const [ts, amt, addr, tx] of items) {
  const t = txs.get(tx);
  if (!t) { console.log("  site payment " + tx + " " + new Date(ts * 1000).toISOString() + " " + amt / 1e8 + " to " + addr.slice(0, 12) + ": NOT in the chain copy"); continue; }
  found++; if (t.fromMain) fromMainN++;
  const o = t.outs.find(x => x[0] === addr); if (o && Math.abs(o[1] - amt) <= 2) amountOk++;
  else console.log("  site payment " + tx + ": chain output to that address " + (o ? o[1] / 1e8 : "none") + " vs site " + amt / 1e8);
  if (!t.fromMain) console.log("  site payment " + tx + " was NOT paid from the Aria main address; first input " + (t.inFirst || "?").slice(0, 14));
}
console.log("Aria check: of " + items.length + " recent site payments, " + found + " are in the chain copy, " + fromMainN + " from the main address, " + amountOk + " with the same amount");
for (const a of Object.keys(M).filter(a => M[a].total_paid > 0)) {
  const s = M[a].total_paid / 1e8, m = byMain[a] || [0, 0], o = byOther[a] || { v: 0, n: 0, from: {} };
  console.log("  " + a.slice(0, 12) + " site " + s.toFixed(2) + " (" + M[a].payments + ") | chain from main " + (m[0] / 1e8).toFixed(2) + " (" + m[1] + ") | other senders " + (o.v / 1e8).toFixed(2) + " (" + o.n + ") " + JSON.stringify(Object.fromEntries(Object.entries(o.from).map(([k, v]) => [k.slice(0, 12), v]))) + " | difference " + (s - m[0] / 1e8).toFixed(2));
}
