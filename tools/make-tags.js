// Adds the block reward tags to the shared files, from the file written by export_tags.py.
// Writes data/tags.json (only blocks that have a tag; every other block up to the tip has none)
// and records it in data/manifest.json.
//
// Usage: node tools/make-tags.js <tags-export.json> [data folder, default data]
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const [, , input, dir = "data"] = process.argv;
if (!input) { console.error("Usage: node tools/make-tags.js <tags-export.json> [data folder]"); process.exit(1); }
const d = JSON.parse(fs.readFileSync(input, "utf8"));
if (d.v !== 1 || !d.tags) throw new Error("not a tags file from export_tags.py");

const tags = {};
for (const h of Object.keys(d.tags).map(Number).sort((a, b) => a - b)) if (d.tags[h]) tags[h] = d.tags[h];
const body = JSON.stringify({ v: 1, tip: d.tip, tags });
fs.writeFileSync(path.join(dir, "tags.json"), body);
const mf = path.join(dir, "manifest.json"), m = JSON.parse(fs.readFileSync(mf, "utf8"));
m.tags = { file: "tags.json", tip: d.tip, bytes: Buffer.byteLength(body), hash: crypto.createHash("sha256").update(body).digest("hex").slice(0, 12) };
fs.writeFileSync(mf, JSON.stringify(m, null, 1) + "\n");
console.log("tags for " + Object.keys(tags).length + " of " + (d.tip + 1) + " blocks, up to block " + d.tip + ", " + (m.tags.bytes / 1e6).toFixed(2) + " MB");
