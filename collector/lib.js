// Reads TrueNorth blocks from an Electrum server over WebSocket.
// Works in Node 22+ and in a browser (uses the global WebSocket and crypto.subtle).
(function (root) {
  "use strict";
  const SCALE = 1e8; // 1 NORTH = 100,000,000 miettes

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function hexToBytes(h) {
    const b = new Uint8Array(h.length / 2);
    for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16);
    return b;
  }
  function bytesToHex(b) {
    let s = "";
    for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
    return s;
  }
  const reverseHex = h => bytesToHex(hexToBytes(h).reverse());

  async function sha256(bytes) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  }
  async function sha256d(bytes) {
    return sha256(await sha256(bytes));
  }

  // Merkle root of a list of txids (txids as shown by explorers). Returns hex in header byte order.
  async function merkleRoot(txids) {
    if (!txids.length) return "";
    let level = txids.map(t => hexToBytes(reverseHex(t)));
    while (level.length > 1) {
      const next = [];
      for (let i = 0; i < level.length; i += 2) {
        const a = level[i], b = level[i + 1] || level[i];
        const both = new Uint8Array(64);
        both.set(a, 0);
        both.set(b, 32);
        next.push(await sha256d(both));
      }
      level = next;
    }
    return bytesToHex(level[0]);
  }

  // One WebSocket connection with request/response matching.
  function connect(url, opts) {
    opts = opts || {};
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      let id = 0, closed = false, opened = false, calls = 0;
      const pend = new Map();
      const failAll = e => {
        closed = true;
        pend.forEach(p => { clearTimeout(p.t); p.rej(e); });
        pend.clear();
      };
      const api = {
        call(method, params) {
          return new Promise((res, rej) => {
            if (closed) return rej(new Error("connection closed"));
            const i = ++id;
            calls++;
            const t = setTimeout(() => { pend.delete(i); rej(new Error("timeout: " + method)); }, opts.timeout || 30000);
            pend.set(i, { res, rej, t });
            ws.send(JSON.stringify({ jsonrpc: "2.0", id: i, method, params }));
          });
        },
        close() { closed = true; try { ws.close(); } catch (e) { /* ignore */ } },
        get closed() { return closed; },
        get calls() { return calls; }
      };
      ws.onopen = async () => {
        opened = true;
        try {
          await api.call("server.version", [opts.client || "truenorth-tracker", "1.4"]);
          resolve(api);
        } catch (e) { reject(e); }
      };
      ws.onerror = () => { if (!opened) reject(new Error("could not connect")); failAll(new Error("connection error")); };
      ws.onclose = () => failAll(new Error("connection closed"));
      ws.onmessage = ev => {
        let d;
        try { d = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data)); } catch (e) { return; }
        const p = pend.get(d.id);
        if (!p) return; // notifications and stray messages
        pend.delete(d.id);
        clearTimeout(p.t);
        if (d.error !== undefined && d.error !== null) {
          const e = new Error((d.error && d.error.message) || JSON.stringify(d.error));
          e.rpc = true;
          e.code = d.error && d.error.code;
          p.rej(e);
        } else p.res(d.result);
      };
    });
  }

  // Retry network failures, but never server answers (those are final).
  async function retry(fn, tries) {
    for (let a = 0; ; a++) {
      try { return await fn(); } catch (e) {
        if (e.rpc || a >= tries) throw e;
        await sleep(500 * (a + 1));
      }
    }
  }

  async function mapLimit(items, n, fn) {
    const out = new Array(items.length);
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
    }));
    return out;
  }

  // Transaction ids of a block, in order. merkleHdr is the merkle root from the block header:
  // when the first transaction id equals it, the block has only that transaction.
  async function listTxids(c, h, merkleHdr) {
    const first = await retry(() => c.call("blockchain.transaction.id_from_pos", [h, 0]), 3);
    if (merkleHdr && reverseHex(first) === merkleHdr) return [first];
    const ids = [first], K = 8;
    for (let p = 1; ; p += K) {
      const wave = await Promise.all(Array.from({ length: K }, (_, j) =>
        retry(() => c.call("blockchain.transaction.id_from_pos", [h, p + j]), 3)
          .then(x => ({ ok: true, x }), e => { if (e.rpc) return { ok: false }; throw e; })));
      let end = false;
      for (const r of wave) { if (!r.ok) { end = true; break; } ids.push(r.x); }
      if (end) break;
    }
    return ids;
  }

  // Block headers (80 bytes each, as hex) for a range of heights, in one request.
  async function getHeaders(c, from, count) {
    const r = await retry(() => c.call("blockchain.block.headers", [from, count]), 3);
    const out = [];
    for (let i = 0; i < r.count; i++) out.push(r.hex.slice(i * 160, (i + 1) * 160));
    return out;
  }

  const getTx = (c, txid) => retry(() => c.call("blockchain.transaction.get", [txid, true]), 3);

  function outInfo(o) {
    const s = o.scriptPubKey || {};
    let a = s.address || null;
    if (!a && s.desc) { const m = /^addr\((.+)\)#/.exec(s.desc); if (m) a = m[1]; }
    return { a, v: Math.round(Number(o.value) * SCALE) };
  }

  // ctx.cache keeps decoded transactions we looked up, so a payout's inputs are read once.
  async function prevOut(c, ctx, txid, n) {
    let outs = ctx.cache.get(txid);
    if (!outs) {
      const t = await getTx(c, txid);
      outs = t.vout.map(outInfo);
      ctx.cache.set(txid, outs);
      if (ctx.cache.size > 50000) ctx.cache.delete(ctx.cache.keys().next().value);
    }
    return outs[n] || { a: null, v: 0 };
  }

  // Everything we keep about one block. Throws if the transaction list does not match the header.
  async function fetchBlock(c, h, ctx, hdr) {
    ctx = ctx || { cache: new Map() };
    if (!hdr) hdr = await retry(() => c.call("blockchain.block.header", [h]), 3);
    if (typeof hdr !== "string" || hdr.length < 160) throw new Error("block " + h + ": unexpected header");
    const time = parseInt(reverseHex(hdr.slice(136, 144)), 16);
    const ids = await listTxids(c, h, hdr.slice(72, 136));
    const root = await merkleRoot(ids);
    if (root !== hdr.slice(72, 136)) {
      throw new Error("block " + h + ": the " + ids.length + " transactions found do not match the block header");
    }
    const txs = await mapLimit(ids, 6, async id => {
      const t = await getTx(c, id);
      const cb = !!(t.vin[0] && t.vin[0].coinbase);
      const outs = t.vout.map(outInfo);
      const ins = cb ? [] : await mapLimit(t.vin, 4, v => prevOut(c, ctx, v.txid, v.vout));
      ctx.cache.set(id, outs);
      return { id, cb, ins, outs, coinbase: cb ? t.vin[0].coinbase : null };
    });
    return { h, time, coinbase: txs[0] && txs[0].coinbase, txs };
  }

  // Turn fetched blocks into the compact form stored in the shard files.
  function pack(blocks) {
    const addrs = [], idx = new Map();
    const ai = a => {
      if (!a) return -1;
      let i = idx.get(a);
      if (i === undefined) { i = addrs.length; addrs.push(a); idx.set(a, i); }
      return i;
    };
    const bl = [], txs = [];
    for (const b of blocks) {
      bl.push([b.h, b.time, b.txs.length, b.coinbase]);
      for (const t of b.txs) {
        txs.push([t.id, b.time, b.h, t.cb ? 1 : 0,
          t.ins.map(x => [ai(x.a), x.v]), t.outs.map(x => [ai(x.a), x.v])]);
      }
    }
    return { v: 2, from: blocks[0].h, to: blocks[blocks.length - 1].h, addrs, blocks: bl, txs };
  }

  const api = { connect, fetchBlock, getHeaders, pack, merkleRoot, listTxids, mapLimit, retry, sleep };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TNChain = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
