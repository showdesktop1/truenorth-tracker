#!/usr/bin/env python3
"""Reads the reward tag (coinbase text) of every block from your node and writes tags-export.json.
Run it in the same folder as export_chain.py:   python3 export_tags.py --datadir ~/north-mainnet
Safe to re-run: it continues from the last block in the output file and re-reads the last 10 blocks."""
import argparse, json, os, re, sys, time

try:
    import export_chain
except ImportError:
    sys.exit("Put this file in the same folder as export_chain.py (usually your home folder) and run it from there.")

p = argparse.ArgumentParser()
p.add_argument("--datadir", default=os.path.expanduser("~/north-mainnet"))
p.add_argument("--url", default=None)
p.add_argument("--user")
p.add_argument("--password")
p.add_argument("--out", default="tags-export.json")
a = p.parse_args()

url = a.url
if not url:  # use the same default address export_chain.py uses
    m = re.search(r'--url["\'][^)]*?default\s*=\s*["\']([^"\']+)', open(export_chain.__file__).read(), re.S)
    url = m.group(1) if m else None
if not url:
    sys.exit("Could not find the node address. Run again with  --url http://127.0.0.1:PORT  (the same one export_chain.py uses).")

if a.user:
    auth = a.user + ":" + (a.password or "")
else:
    cookie = os.path.join(a.datadir, ".cookie")
    if not os.path.exists(cookie):
        sys.exit("No .cookie file at " + cookie + ". Start the node or pass --datadir.")
    auth = open(cookie).read().strip()

rpc = export_chain.RPC(url, auth)
tip = rpc.call("getblockcount")
tags = {}
if os.path.exists(a.out):
    try:
        old = json.load(open(a.out))
        if old.get("v") == 1:
            tags = {int(k): v for k, v in old["tags"].items()}
    except Exception:
        pass
start = max(0, max(tags) - 10) if tags else 0
tags = {h: v for h, v in tags.items() if h < start}

def text_of(hexstr):
    """Readable text inside a coinbase script (letters, digits, punctuation), binary bytes dropped."""
    raw = bytes.fromhex(hexstr)
    runs = re.findall(rb"[\x20-\x7e]{4,}", raw)
    return " ".join(r.decode("ascii").strip() for r in runs)

t0 = time.time()
for h in range(start, tip + 1):
    blk = rpc.call("getblock", rpc.call("getblockhash", h), 2)
    vin = blk["tx"][0].get("vin", [{}])[0]
    tags[h] = text_of(vin.get("coinbase", ""))
    if h % 500 == 0:
        print("  block %d / %d (%d s)" % (h, tip, time.time() - t0))
out = {"v": 1, "tip": tip, "tipHash": rpc.call("getblockhash", tip), "generated": int(time.time()),
       "tags": {str(h): tags[h] for h in sorted(tags)}}
json.dump(out, open(a.out, "w"), separators=(",", ":"))
print("Done. %d blocks, %.1f MB. Wrote %s" % (len(tags), os.path.getsize(a.out) / 1e6, a.out))
