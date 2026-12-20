const { loadWatches, saveWatches, cors } = require("./_store");
module.exports = async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  try {
    const b = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const sub = b.subscription, matchId = String(b.matchId || "");
    if (!sub || !sub.endpoint || !matchId) return res.status(400).json({ error: "missing" });
    let watches = await loadWatches();
    watches = watches.filter(w => !(w.subscription.endpoint === sub.endpoint && w.matchId === matchId));
    if (b.action !== "off") {
      watches.push({ subscription: sub, matchId, score: b.score || "0-0", state: b.state || "pre",
        home: b.home || "", away: b.away || "", at: Date.now() });
    }
    // limpa registros velhos (>3 dias)
    watches = watches.filter(w => Date.now() - (w.at || 0) < 3 * 24 * 3600 * 1000);
    await saveWatches(watches);
    return res.status(200).json({ ok: true, total: watches.length });
  } catch (e) { return res.status(500).json({ error: String(e && e.message || e) }); }
};
