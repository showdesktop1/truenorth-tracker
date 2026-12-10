// Brings the data that is already live on the site into a data folder, so each run adds to it instead of starting from the
// copy saved in the repository. Usage: node collector/fetchlive.js <data dir> <live data address>
// Nothing is changed unless every file arrives and the live copy is at least as new as the saved one.
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const sha12 = t => crypto.createHash("sha256").update(t).digest("hex").slice(0, 12);
const wait = ms => new Promise(r => setTimeout(r, ms));
const dir = process.argv[2] || "data";
const base = (process.argv[3] || "https://showdesktop1.github.io/truenorth-tracker/data/").replace(/\/*$/, "/");
const get = async name => {
  const r = await fetch(base + name + "?t=" + Date.now(), { headers: { "cache-control": "no-cache" } });
  if (!r.ok) throw new Error(name + ": HTTP " + r.status);
  return r.text();
};
async function run() {
  let local = null;
  try { local = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")); } catch (e) { /* none saved */ }
  let text, live;
  // The site is served from several places that do not all update at the same moment, so ask a few times and keep the newest answer.
  try {
    for (let i = 0; i < 4; i++) {
      if (i) await wait(4000);
      const t = await get("manifest.json"), j = JSON.parse(t);
      if (!live || Number(j.tip) > Number(live.tip) || (Number(j.tip) === Number(live.tip) && Number(j.generated) > Number(live.generated))) { live = j; text = t; }
    }
  }
  catch (e) { console.log("No live data to start from (" + e.message + "); stopping so the older saved copy is not published."); process.exit(1); }
  if (!live || live.v !== 2 || !Array.isArray(live.shards)) { console.log("The live manifest is not usable; stopping."); process.exit(1); }
  if (local && Number(live.tip) < Number(local.tip)) { console.log("The saved copy (block " + local.tip + ") is newer than the live one (block " + live.tip + "); using the saved copy."); return; }
  const names = new Set([...live.shards.map(s => s.file)]);
  if (live.tags && live.tags.file) names.add(live.tags.file);
  Object.values(live.poolsite || {}).forEach(x => x && x.file && names.add(x.file));
  const got = new Map();
  try {
    const want = new Map(live.shards.map(x => [x.file, x.hash]));
    if (live.tags && live.tags.file) want.set(live.tags.file, live.tags.hash);
    Object.values(live.poolsite || {}).forEach(x => x && x.file && want.set(x.file, x.hash));
    for (const n of names) {
      let t = null, last = null;
      for (let i = 0; i < 4; i++) { // a file from an older version of the site would not match the manifest, so read it again
        if (i) await wait(6000);
        t = await get(n); JSON.parse(t);
        if (!want.get(n) || sha12(t) === want.get(n)) break;
        last = t; t = null;
      }
      if (t === null) {
        // Still different after several reads. If the live copy is a whole, readable file the next write rebuilds it and the manifest together, so it is used (a stuck mismatch would otherwise stop every run).
        console.log("WARNING: " + n + " does not match the live manifest (manifest " + want.get(n) + ", file " + sha12(last) + ", " + last.length + " characters); using the live file as it is.");
        if (/^chain-/.test(n)) { // an older copy of the newest file would lose blocks, so it must reach the manifest's tip
          const top = Math.max(...JSON.parse(last).txs.map(x => x[0]));
          if (top < Number(live.tip)) throw new Error(n + " ends at block " + top + " but the manifest is at " + live.tip);
        }
        t = last;
      }
      got.set(n, t);
    }
  } catch (e) { console.log("Could not read all live files (" + e.message + ")."); throw Object.assign(new Error("files do not match"), { retry: true }); }
  for (const n of ["poolstats.json", "runs.json", "aria-blocks.json"]) { try { const t = await get(n); JSON.parse(t); got.set(n, t); } catch (e) { /* optional */ } }
  fs.mkdirSync(dir, { recursive: true });
  for (const [n, t] of got) fs.writeFileSync(path.join(dir, n), t);
  fs.writeFileSync(path.join(dir, "manifest.json"), text);
  console.log("Started from the live data at block " + live.tip + " (" + (got.size + 1) + " files).");
}
// The manifest and a data file can come from two different versions of the site for a moment, so the whole read is started again (with a fresh manifest) a few times before giving up.
(async () => {
  for (let a = 1; ; a++) {
    try { await run(); return; } catch (e) {
      if (!e.retry || a >= 6) { console.log("Stopping so the older saved copy is not published."); process.exit(1); }
      console.log("Trying again (" + a + " of 5)."); await wait(10000);
    }
  }
})();
