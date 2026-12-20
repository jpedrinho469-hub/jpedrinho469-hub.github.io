const webpush = require("web-push");
const { loadWatches, saveWatches, cors } = require("./_store");
webpush.setVapidDetails("mailto:futbit@futbitapp.vercel.app",
  process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
async function fetchMatches() {
  const map = new Map();
  const now = Date.now();
  await Promise.all([-1, 0].map(async (off) => {
    const d = new Date(now + off * 86400000);
    const ymd = d.toISOString().slice(0, 10).replace(/-/g, "");
    try {
      const r = await fetch("https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=" + ymd + "&limit=400&_=" + Date.now());
      const j = await r.json();
      for (const ev of j.events || []) {
        const comp = (ev.competitions || [])[0] || {};
        const cs = comp.competitors || [];
        const home = cs.find(c => c.homeAway === "home") || cs[0] || {};
        const away = cs.find(c => c.homeAway === "away") || cs[1] || {};
        map.set(String(ev.id), {
          state: ev.status && ev.status.type && ev.status.type.state || "pre",
          clock: ev.status && ev.status.displayClock || "",
          home: home.team && home.team.displayName || "", away: away.team && away.team.displayName || "",
          hs: Number(home.score || 0), as: Number(away.score || 0),
        });
      }
    } catch (e) {}
  }));
  return map;
}
module.exports = async (req, res) => {
  cors(res);
  if (req.headers["x-check-secret"] !== process.env.FUTBIT_CHECK_SECRET)
    return res.status(401).json({ error: "auth" });
  try {
    let watches = await loadWatches();
    if (!watches.length) return res.status(200).json({ ok: true, watches: 0, sent: 0 });
    const matches = await fetchMatches();
    let sent = 0; let dirty = false; const keep = [];
    for (const w of watches) {
      const m = matches.get(w.matchId);
      if (!m) { keep.push(w); continue; }
      const score = m.hs + "-" + m.as;
      const line = m.home + " " + m.hs + " × " + m.as + " " + m.away;
      let title = null;
      if (w.state === "pre" && m.state === "in") title = "▶️ Começou!";
      else if (w.score !== score && (m.state === "in" || m.state === "post")) title = "⚽ GOL!";
      let ended = false;
      if (w.state === "in" && m.state === "post") { title = title || "🏁 Fim de jogo"; ended = true; }
      const sig = score + "-" + m.state;
      if (title && w.lastSig === sig) title = null;
      if (title) { w.lastSig = sig; dirty = true;
        try {
          await webpush.sendNotification(w.subscription, JSON.stringify({
            title, body: line + (m.clock && m.state === "in" ? " · " + m.clock : ""),
            tag: "futbit-" + w.matchId + "-" + score + "-" + m.state, url: "/",
          }), { TTL: 3600, urgency: "high" });
          sent++;
        } catch (e) {
          if (e && (e.statusCode === 404 || e.statusCode === 410)) continue;
        }
      }
      if (ended) { dirty = true; continue; }
      if (w.score !== score || w.state !== m.state) dirty = true;
      w.score = score; w.state = m.state; keep.push(w);
    }
    if (dirty || keep.length !== watches.length) await saveWatches(keep);
    return res.status(200).json({ ok: true, watches: keep.length, sent });
  } catch (e) { return res.status(500).json({ error: String(e && e.message || e) }); }
};
