// Prints "yes" when the pool websites have not been read for the given number of seconds (default 600), otherwise "no".
// With "mark" as the third argument it records that they were just read. The record is data/runs.json, which is published with the site.
const fs = require("fs"), path = require("path");
const dir = process.argv[2] || "data", secs = Number(process.argv[3]) || 600, mark = process.argv[4] === "mark";
const f = path.join(dir, "runs.json");
let r = {}; try { r = JSON.parse(fs.readFileSync(f, "utf8")) || {}; } catch (e) { /* first run */ }
const now = Math.floor(Date.now() / 1000);
if (mark) { r.pools = now; fs.writeFileSync(f, JSON.stringify(r)); return; }
console.log(!r.pools || now - r.pools >= secs ? "yes" : "no");
