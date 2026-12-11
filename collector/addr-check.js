// Explains where one address's pool payouts come from (log only): usage: node collector/addr-check.js data <address>
const fs = require("fs"), path = require("path"), dir = process.argv[2] || "data", A0 = process.argv[3];
const J = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch (e) { return null; } };
const mf = J("manifest.json"), T = (J("tags.json") || {}).tags || {}, bl = J("ironpool-blocklog.json"), pays = J("ironpool-pays.json");
const site = new Map(); if (bl) bl.items.forEach(([t, h, st, ai]) => site.set(h, ["accepted", "pending", "orphaned", "stale"][st] + " by " + bl.addrs[ai].slice(0, 12)));
const ptx = new Set(pays ? pays.items.map(p => p[0]) : []);
let n = 0, tot = 0; const tags = {}, inSite = {}, sample = [], paidTx = [];
for (const sh of mf.shards) {
  const c = JSON.parse(fs.readFileSync(path.join(dir, sh.file), "utf8")), A = c.addrs;
  for (const [h, tm, id, cb, ins, outs] of c.txs) {
    const mine = outs.filter(([i]) => i >= 0 && A[i] === A0), spent = ins.some(([i]) => i >= 0 && A[i] === A0);
    if (cb && mine.length) {
      n++; tot += mine[0][1]; const tg = String(T[h] || "none").replace(/^.(?=.*\/)/, ""); tags[tg] = (tags[tg] || 0) + 1;
      const s = site.get(h) || "not in IronPool's block list"; inSite[s.split(" by ")[0]] = (inSite[s.split(" by ")[0]] || 0) + 1;
      if (sample.length < 4) sample.push(h + " tag " + tg + " | pool site: " + s + " | biggest output " + A[outs.slice().sort((a, b) => b[1] - a[1])[0][0]].slice(0, 12));
    } else if (mine.length || spent) paidTx.push(h + " " + id.slice(0, 12) + (mine.length ? " received " + mine[0][1] / 1e8 : " spent") + " from " + ins.map(([i]) => i >= 0 ? A[i].slice(0, 12) : "?").slice(0, 2).join(",") + " in IronPool payments list: " + ptx.has(id));
  }
}
console.log("Address check " + A0.slice(0, 14) + ": " + n + " coinbase payouts, " + (tot / 1e8).toFixed(2) + " NORTH; coinbase tags " + JSON.stringify(tags) + "; IronPool's own list says " + JSON.stringify(inSite));
sample.forEach(l => console.log("  " + l)); console.log("  other transactions: " + paidTx.length); paidTx.slice(0, 5).forEach(l => console.log("  " + l));
// how many blocks IronPool lists for this address, by result, against the accepted-only file the app reads
if (bl) {
  const cnt = {}, accH = new Set(); let dup = 0;
  bl.items.forEach(([t, h, st, ai]) => { if (bl.addrs[ai] !== A0) return; const k = ["accepted", "pending", "orphaned", "stale"][st]; cnt[k] = (cnt[k] || 0) + 1; if (st === 0) { if (accH.has(h)) dup++; accH.add(h); } });
  const ab = J("ironpool-blocks.json"), ai0 = ab ? ab.addrs.indexOf(A0) : -1, inFile = ab ? ab.items.filter(x => x[2] === ai0).length : 0;
  console.log("  IronPool block list for this address by result " + JSON.stringify(cnt) + "; accepted heights listed twice: " + dup + "; accepted-only file has " + inFile);
}
