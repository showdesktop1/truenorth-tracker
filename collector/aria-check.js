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
// match each recent site payment by address and amount (the site's 12-character tx text is not always the chain txid)
const byAddr = {};
for (const sh of mf.shards) { const c = J(sh.file), A = c.addrs; for (const t of c.txs) { if (t[3] || !t[4].some(x => x[0] >= 0 && A[x[0]] === main)) continue; for (const [i, v] of t[5]) if (i >= 0 && M[A[i]]) (byAddr[A[i]] = byAddr[A[i]] || []).push([t[1], v, t[2], t[0]]); } }
let byTx = 0, byAmt = 0, none = 0; const shown = [];
for (const [ts, amt, addr, tx] of items) {
  const t = txs.get(tx), o = t && t.outs.find(x => x[0] === addr);
  if (o && Math.abs(o[1] - amt) <= 2) byTx++;
  const m = (byAddr[addr] || []).find(x => Math.abs(x[1] - amt) <= 2);
  if (m) { byAmt++; if (!(o && Math.abs(o[1] - amt) <= 2) && shown.length < 4) shown.push("  site " + tx + " " + (amt / 1e8).toFixed(4) + " at " + new Date(ts * 1000).toISOString() + " = chain tx " + m[2].slice(0, 12) + " in block " + m[3] + " at " + new Date(m[0] * 1000).toISOString() + " (time gap " + (m[0] - ts) + " s)"); }
  else { none++; if (shown.length < 8) shown.push("  site " + tx + " " + (amt / 1e8).toFixed(4) + " to " + addr.slice(0, 12) + " at " + new Date(ts * 1000).toISOString() + ": no chain payment from the main address with that amount"); }
}
shown.forEach(l => console.log(l));
for (const [ts, amt, addr, tx] of items.slice(0, 2)) { const t = txs.get(tx); console.log("  detail " + tx + " site " + new Date(ts * 1000).toISOString() + " " + (amt / 1e8).toFixed(8) + " to " + addr.slice(0, 12) + (t ? ": chain tx in block " + t.h + " at " + new Date(t.tm * 1000).toISOString() + ", first input " + (t.inFirst || "?").slice(0, 12) + ", outputs " + t.outs.map(o => (o[0] || "?").slice(0, 10) + " " + (o[1] / 1e8).toFixed(4)).join(", ") : ": no chain tx starts with that text")); }
console.log("Aria check: of " + items.length + " recent site payments, " + byTx + " match a chain payment by tx text and amount, " + byAmt + " match one by address and amount, " + none + " match nothing");
for (const a of Object.keys(M).filter(a => M[a].total_paid > 0)) {
  const s = M[a].total_paid / 1e8, m = byMain[a] || [0, 0], o = byOther[a] || { v: 0, n: 0, from: {} };
  console.log("  " + a.slice(0, 12) + " site " + s.toFixed(2) + " (" + M[a].payments + ") | chain from main " + (m[0] / 1e8).toFixed(2) + " (" + m[1] + ") | other senders " + (o.v / 1e8).toFixed(2) + " (" + o.n + ") " + JSON.stringify(Object.fromEntries(Object.entries(o.from).map(([k, v]) => [k.slice(0, 12), v]))) + " | difference " + (s - m[0] / 1e8).toFixed(2));
}
