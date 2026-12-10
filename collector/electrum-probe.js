// Tries the TrueNorth Electrum server and prints what it supports, so it can be used as a main source. Log only; nothing is written.
const tls = require("tls"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const HOST = "electrum.tnexplore.com", PORT = 50002, dir = process.argv[2] || "data";
const CH = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function bech(addr) { // north1... -> scriptPubKey bytes
  const s = addr.toLowerCase(), i = s.lastIndexOf("1"), data = [...s.slice(i + 1)].map(c => CH.indexOf(c)).slice(0, -6);
  const v = data[0]; let acc = 0, bits = 0; const out = [];
  for (const x of data.slice(1)) { acc = (acc << 5) | x; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); acc &= (1 << bits) - 1; } }
  return Buffer.from([v ? 0x50 + v : 0, out.length, ...out]);
}
const sh = a => Buffer.from(crypto.createHash("sha256").update(bech(a)).digest()).reverse().toString("hex");
const sock = tls.connect({ host: HOST, port: PORT, servername: HOST, rejectUnauthorized: false });
let id = 0, buf = ""; const pend = new Map();
sock.on("data", d => { buf += d; let n; while ((n = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, n); buf = buf.slice(n + 1); try { const j = JSON.parse(l); if (j.id && pend.has(j.id)) { pend.get(j.id)(j); pend.delete(j.id); } else console.log("notification", l.slice(0, 200)); } catch (e) { } } });
const call = (method, params = []) => new Promise((res, rej) => { const i = ++id, t0 = Date.now(); const to = setTimeout(() => rej(new Error("timeout " + method)), 15000); pend.set(i, j => { clearTimeout(to); res({ r: j.result, e: j.error, ms: Date.now() - t0 }); }); sock.write(JSON.stringify({ id: i, method, params }) + "\n"); });
const show = (m, x) => console.log(m + " (" + x.ms + " ms): " + JSON.stringify(x.e ? { error: x.e } : x.r).slice(0, 600));
sock.on("error", e => { console.log("Electrum connection failed: " + e.message); process.exit(0); });
setTimeout(() => { console.log("Electrum probe timed out"); process.exit(0); }, 90000);
sock.on("secureConnect", async () => {
  try {
    console.log("Electrum connected");
    show("server.version", await call("server.version", ["trackerprobe", "1.4"]));
    show("server.features", await call("server.features"));
    const tip = await call("blockchain.headers.subscribe"); show("headers.subscribe", tip);
    try { const mf = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")); console.log("chain copy tip " + mf.tip + " vs Electrum " + (tip.r && tip.r.height)); } catch (e) { }
    const w = JSON.parse(fs.readFileSync(path.join(dir, "ironpool-wallets.json"), "utf8")), a = Object.keys(w.wallets || {})[0];
    if (a) {
      const s = sh(a); console.log("sample address " + a);
      show("scripthash.get_balance", await call("blockchain.scripthash.get_balance", [s]));
      const h = await call("blockchain.scripthash.get_history", [s]); show("scripthash.get_history", h);
      const first = h.r && h.r.length ? h.r[h.r.length - 1] : null;
      if (first) { const t = await call("blockchain.transaction.get", [first.tx_hash, true]); show("transaction.get verbose", t); }
      show("scripthash.subscribe", await call("blockchain.scripthash.subscribe", [s]));
    }
    if (tip.r) show("block.header", await call("blockchain.block.header", [tip.r.height]));
    for (const m of [["blockchain.block.headers", [tip.r.height - 2, 3]], ["blockchain.transaction.get_merkle", []], ["mempool.get_fee_histogram", []], ["server.banner", []], ["blockchain.transaction.id_from_pos", [tip.r.height, 0]]]) { try { show(m[0], await call(m[0], m[1])); } catch (e) { console.log(m[0] + " " + e.message); } }
  } catch (e) { console.log("Electrum probe failed: " + e.message); }
  process.exit(0);
});
