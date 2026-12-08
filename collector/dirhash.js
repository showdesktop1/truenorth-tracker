// Prints a short fingerprint of every file in a folder, to tell whether a run changed anything.
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const dir = process.argv[2] || "data", h = crypto.createHash("sha1");
fs.readdirSync(dir).filter(n => n !== "runs.json").sort().forEach(n => { h.update(n); h.update(fs.readFileSync(path.join(dir, n))); });
console.log(h.digest("hex").slice(0, 12));
