// Looks at IronPool's CSV downloads (log only).
(async () => {
  for (const n of ["blocks", "payments"]) {
    for (const u of ["https://ironpoolmining.com/history/" + n + ".csv", "https://ironpoolmining.com/history/" + n + "?format=csv"]) {
      try {
        const t0 = Date.now(), r = await fetch(u, { headers: { accept: "text/csv,*/*" } }), t = await r.text(), L = t.split(/\r?\n/).filter(Boolean);
        console.log("CSV " + u + ": HTTP " + r.status + ", " + r.headers.get("content-type") + ", " + t.length + " bytes, " + L.length + " lines, " + (Date.now() - t0) + " ms");
        if (r.ok) { console.log("  header: " + L[0]); L.slice(1, 4).forEach(l => console.log("  first: " + l.slice(0, 300))); L.slice(-2).forEach(l => console.log("  last: " + l.slice(0, 300))); break; }
      } catch (e) { console.log("CSV " + u + ": " + e.message); }
    }
  }
  for (const n of ["blocks", "payments"]) {
    try { const r = await fetch("https://ironpoolmining.com/history/" + n + "?page=1", { headers: { accept: "application/json" } }), j = await r.json(); console.log("JSON " + n + ": keys " + Object.keys(j).join(",") + "; pages " + j.pages + "; total " + j.total + "; per page " + (j.items || []).length + "; item " + JSON.stringify((j.items || [])[0]).slice(0, 400)); } catch (e) { console.log("JSON " + n + ": " + e.message); }
  }
})();
