// Brings the data that is already live on the site into a data folder, so each run adds to it instead of starting from the
// copy saved in the repository. Usage: node collector/fetchlive.js <data dir> <live data address>
// Nothing is changed unless every file arrives and the live copy is at least as new as the saved one.
const fs = require("fs"), path = require("path");
const dir = process.argv[2] || "data";
const base = (process.argv[3] || "https://showdesktop1.github.io/truenorth-tracker/data/").replace(/\/*$/, "/");
const get = async name => {
  const r = await fetch(base + name + "?t=" + Date.now(), { headers: { "cache-control": "no-cache" } });
  if (!r.ok) throw new Error(name + ": HTTP " + r.status);
  return r.text();
};
(async () => {
  let local = null;
  try { local = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")); } catch (e) { /* none saved */ }
  let text, live;
  try { text = await get("manifest.json"); live = JSON.parse(text); }
  catch (e) { console.log("No live data to start from (" + e.message + "); using the saved copy."); return; }
  if (!live || live.v !== 2 || !Array.isArray(live.shards)) { console.log("The live manifest is not usable; using the saved copy."); return; }
  if (local && Number(live.tip) < Number(local.tip)) { console.log("The saved copy (block " + local.tip + ") is newer than the live one (block " + live.tip + "); using the saved copy."); return; }
  const names = new Set([...live.shards.map(s => s.file)]);
  if (live.tags && live.tags.file) names.add(live.tags.file);
  Object.values(live.poolsite || {}).forEach(x => x && x.file && names.add(x.file));
  const got = new Map();
  try {
    for (const n of names) { const t = await get(n); JSON.parse(t); got.set(n, t); }
  } catch (e) { console.log("Could not read all live files (" + e.message + "); using the saved copy."); return; }
  for (const n of ["poolstats.json", "runs.json", "aria-blocks.json"]) { try { const t = await get(n); JSON.parse(t); got.set(n, t); } catch (e) { /* optional */ } }
  fs.mkdirSync(dir, { recursive: true });
  for (const [n, t] of got) fs.writeFileSync(path.join(dir, n), t);
  fs.writeFileSync(path.join(dir, "manifest.json"), text);
  console.log("Started from the live data at block " + live.tip + " (" + (got.size + 1) + " files).");
})();
