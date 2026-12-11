// Looks at how far back AriaPool's pages go and whether they can be paged or downloaded (log only).
const B = "https://pool.ariabrain.com/north-api/";
const tryGet = async (path, label) => {
  try {
    const t0 = Date.now(), r = await fetch(B + path, { headers: { accept: "application/json,text/csv,*/*" } }), txt = await r.text();
    let info = "";
    try {
      const j = JSON.parse(txt), arr = Array.isArray(j) ? j : (j.payments || j.blocks || j.items || j.history || null);
      info = "json " + (Array.isArray(j) ? "array" : "keys " + Object.keys(j).slice(0, 12).join(",")) + (arr ? "; " + arr.length + " items; first " + JSON.stringify(arr[0]).slice(0, 220) + "; last " + JSON.stringify(arr[arr.length - 1]).slice(0, 220) : "");
    } catch (e) { info = "text " + txt.length + " bytes: " + txt.slice(0, 160).replace(/\s+/g, " "); }
    console.log((label || path) + ": HTTP " + r.status + ", " + (r.headers.get("content-type") || "") + ", " + txt.length + " bytes, " + (Date.now() - t0) + " ms; " + info);
  } catch (e) { console.log((label || path) + ": " + e.message); }
};
(async () => {
  for (const p of ["blocks?limit=100", "blocks?limit=500", "blocks?limit=100&offset=100", "blocks?limit=100&page=2", "blocks?limit=100&before=41000", "blocks?page=2", "blocks?offset=100", "blocks?limit=100&height_lt=41000", "blocks/history", "blocks.csv", "blocks?format=csv"]) await tryGet(p);
  for (const p of ["payments", "payments?limit=500", "payments?limit=50&offset=50", "payments?limit=50&page=2", "payments?page=2", "payments?offset=50", "payments?before=1796000000", "payments?since=0", "payments/history", "payments.csv", "payments?format=csv", "payouts", "history/payments", "history/blocks"]) await tryGet(p);
})();
