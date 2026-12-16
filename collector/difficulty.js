// Keeps the difficulty of every recent block in data/difficulty.json (the chain data does not hold it), so the Network tab can work out
// hash rates from our own copy. Starts from the copy that is live on the site, adds the blocks it is missing from the explorer.
//   node collector/difficulty.js [--data data] [--live https://.../data/]
"use strict";
const fs = require("fs"), path = require("path");
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const dir = arg("data", "data"), live = arg("live", "https://showdesktop1.github.io/truenorth-tracker/data/").replace(/\/*$/, "/");
const EXPLORER = process.env.DIFF_EXPLORER || "https://tnexplore.com", KEEP = 12000, file = path.join(dir, "difficulty.json");
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url, text) {
  for (let a = 0; a < 3; a++) {
    try { const r = await fetch(url, { headers: { "cache-control": "no-cache" } }); if (!r.ok) throw new Error("HTTP " + r.status); return text ? await r.text() : await r.json(); }
    catch (e) { if (a === 2) throw e; await sleep(800 * (a + 1)); }
  }
}
async function main() {
  let cur = null;
  try { cur = await get(live + "difficulty.json?t=" + Date.now()); } catch (e) { /* none live yet */ }
  if (!cur || !Array.isArray(cur.d)) { try { cur = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { cur = null; } }
  const tip = Number((await get(EXPLORER + "/api/blocks/tip")).height);
  if (!Number.isFinite(tip)) throw new Error("no tip from the explorer");
  let h0 = cur && Array.isArray(cur.d) && cur.d.length ? cur.h0 : Math.max(0, tip - KEEP + 1), d = cur && Array.isArray(cur.d) ? cur.d.slice() : [], reward = cur && cur.reward;
  const end = () => h0 + d.length - 1;
  for (let a = end() + 1; a <= tip; a += 2000) {
    const to = Math.min(tip, a + 1999), csv = await get(`${EXPLORER}/api/v1/blocks.csv?from=${a}&to=${to}`, true), got = new Map();
    csv.split(/\r?\n/).forEach(l => { const f = l.split(","); if (f.length >= 9 && /^\d+$/.test(f[0])) { got.set(Number(f[0]), Number(Number(f[8]).toPrecision(8))); if (Number(f[5]) > 0) reward = Number(f[5]); } });
    for (let h = a; h <= to; h++) { if (!got.has(h)) throw new Error("block " + h + " missing from the explorer answer"); d.push(got.get(h)); }
  }
  if (d.length > KEEP) { h0 += d.length - KEEP; d = d.slice(-KEEP); }
  const out = { v: 1, h0, tip: h0 + d.length - 1, reward: reward || 512, d };
  if (cur && cur.h0 === h0 && cur.d.length === d.length) { console.log("difficulty: up to date at block " + out.tip); fs.writeFileSync(file, JSON.stringify(cur)); return; }
  fs.writeFileSync(file, JSON.stringify(out));
  console.log("difficulty: " + d.length + " blocks, up to " + out.tip);
}
main().catch(e => { console.log("difficulty: not updated (" + e.message + ")"); });
