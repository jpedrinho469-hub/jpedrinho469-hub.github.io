// FUTBIT push — função única (watch + check + test) de propósito:
// os registros vivem na memória desta instância, então cadastro e
// conferência precisam cair na MESMA função. O Blob virou só backup
// best-effort (lido 1x na partida fria, gravado só quando algo muda):
// em 21/12/2026 o plano grátis estourou as 10.000 Simple Requests
// porque o check lia o Blob a cada 5s, e a store foi pausada por 30 dias.
// Com memória primária + backup raro, o uso fica em dezenas/mês.
const webpush = require("web-push");
let blob = null;
try { blob = require("@vercel/blob"); } catch (e) { blob = null; }
webpush.setVapidDetails("mailto:futbit@futbitapp.vercel.app",
  process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);

const PATH = "futbit-watches.json";
let watches = [];
let loaded = false;
let loading = null;
let checking = false;
let lastPersist = 0;

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-check-secret");
}

async function ensureLoaded() {
  if (loaded || !blob) { loaded = true; return; }
  if (!loading) {
    loading = (async () => {
      try {
        const r = await blob.get(PATH, { access: "private", useCache: false });
        if (r && r.statusCode === 200 && r.stream) {
          const data = JSON.parse((await new Response(r.stream).text()) || "{}");
          const saved = Array.isArray(data.watches) ? data.watches : [];
          const fresh = Date.now() - 3 * 24 * 3600 * 1000;
          for (const w of saved) {
            if ((w.at || 0) < fresh) continue;
            if (!watches.some(x => x.subscription.endpoint === w.subscription.endpoint && x.matchId === w.matchId))
              watches.push(w);
          }
        }
      } catch (e) { /* Blob pausado/indisponível: segue só na memória */ }
      loaded = true;
    })();
  }
  await loading;
}

async function persist(force) {
  if (!blob) return;
  const now = Date.now();
  if (!force && now - lastPersist < 60000) return;
  lastPersist = now;
  try {
    await blob.put(PATH, JSON.stringify({ watches }), {
      access: "private", addRandomSuffix: false, allowOverwrite: true,
      contentType: "application/json", cacheControlMaxAge: 0,
    });
  } catch (e) { /* backup falhou (ex.: store pausada): memória continua valendo */ }
}

async function handleWatch(req, res) {
  const b = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
  const sub = b.subscription, matchId = String(b.matchId || "");
  if (!sub || !sub.endpoint || !matchId) return res.status(400).json({ error: "missing" });
  await ensureLoaded();
  watches = watches.filter(w => !(w.subscription.endpoint === sub.endpoint && w.matchId === matchId));
  if (b.action !== "off") {
    watches.push({ subscription: sub, matchId, score: b.score || "0-0", state: b.state || "pre",
      home: b.home || "", away: b.away || "", startsAt: b.startsAt || null,
      manual: !!b.manual, note: b.note || "", at: Date.now() });
  }
  watches = watches.filter(w => Date.now() - (w.at || 0) < 3 * 24 * 3600 * 1000);
  await persist(true);
  return res.status(200).json({ ok: true, total: watches.length });
}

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

async function handleCheck(req, res) {
  if (req.headers["x-check-secret"] !== process.env.FUTBIT_CHECK_SECRET)
    return res.status(401).json({ error: "auth" });
  if (checking) return res.status(200).json({ ok: true, busy: true, watches: watches.length, sent: 0 });
  checking = true;
  try {
    await ensureLoaded();
    if (!watches.length) return res.status(200).json({ ok: true, watches: 0, sent: 0 });
    const matches = await fetchMatches();
    let sent = 0; let dirty = false; const keep = [];
    for (const w of watches) {
      // Jogo manual (fonte não lista, ex.: Supercopa Saudita): só o
      // aviso de início pelo horário marcado, uma vez, sem placar inventado.
      if (w.manual || String(w.matchId).startsWith("manual-")) {
        const start = w.startsAt ? new Date(w.startsAt).getTime() : 0;
        if (w.state === "pre" && start && Date.now() >= start && Date.now() < start + 30 * 60000 && w.lastSig !== "manual-start") {
          w.lastSig = "manual-start"; dirty = true;
          try {
            await webpush.sendNotification(w.subscription, JSON.stringify({
              title: "▶️ Começou!",
              body: (w.home || "Jogo") + " x " + (w.away || "") + (w.note ? " · " + w.note : ""),
              tag: "futbit-" + w.matchId + "-start", url: "/",
            }), { TTL: 3600, urgency: "high" });
            sent++;
          } catch (e) { /* expirada ou falha: não repete pra não duplicar */ }
          continue; // aviso de início entregue/tentado: encerra o registro
        }
        if (start && Date.now() >= start + 30 * 60000) { dirty = true; continue; }
        keep.push(w); continue;
      }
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
      if (title) {
        // reivindica o acontecimento ANTES de enviar: check sobreposto
        // ou repetido não manda o mesmo aviso duas vezes.
        w.lastSig = sig; dirty = true;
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
    watches = keep;
    if (dirty) await persist(sent > 0);
    return res.status(200).json({ ok: true, watches: keep.length, sent });
  } finally { checking = false; }
}

async function handleTest(req, res) {
  const b = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
  if (!b.subscription || !b.subscription.endpoint) return res.status(400).json({ error: "missing" });
  await new Promise(r => setTimeout(r, 15000));
  await webpush.sendNotification(b.subscription, JSON.stringify({
    title: "🔔 FUTBIT — teste deu certo!",
    body: "Notificação chegou com o site fechado. Agora é só ativar o sininho no jogo que tu quiser.",
    tag: "futbit-teste", url: "/",
  }), { TTL: 3600, urgency: "high" });
  return res.status(200).json({ ok: true });
}

async function handleGames(req, res, url) {
  const day = url.searchParams.get("day") || "";
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return res.status(400).json({ error: "missing" });
  const d = m[3] + "/" + m[2] + "/" + m[1];
  const u = "https://webws.365scores.com/web/games/?appTypeId=5&langId=31&startDate=" + d +
    "&endDate=" + d + "&timezoneName=America/Sao_Paulo";
  const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" } });
  const j = await r.json();
  const games = (j.games || []).filter(g => g.sportId === 1).map(g => ({
    id: String(g.id), comp: g.competitionDisplayName || "Futebol",
    home: g.homeCompetitor && g.homeCompetitor.name, away: g.awayCompetitor && g.awayCompetitor.name,
    startsAt: g.startTime,
    hs: g.homeCompetitor && g.homeCompetitor.score != null ? Number(g.homeCompetitor.score) : null,
    as: g.awayCompetitor && g.awayCompetitor.score != null ? Number(g.awayCompetitor.score) : null,
    clock: g.gameTimeDisplay || null, statusText: g.statusText || null,
    state: g.statusGroup === 3 ? "in" : g.statusGroup === 4 ? "post" : "pre",
  })).filter(g => g.home && g.away && g.startsAt);
  return res.status(200).json({ games });
}
async function handleScore(req, res, url) {
  const id = url.searchParams.get("id") || "";
  const day = url.searchParams.get("day") || "";
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!/^\d+$/.test(id) || !m) return res.status(400).json({ error: "missing" });
  const d = m[3] + "/" + m[2] + "/" + m[1];
  const u = "https://webws.365scores.com/web/games/?appTypeId=5&langId=31&startDate=" + d +
    "&endDate=" + d + "&timezoneName=America/Sao_Paulo";
  const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" } });
  const j = await r.json();
  const g = (j.games || []).find(x => String(x.id) === id);
  if (!g) return res.status(404).json({ error: "notfound" });
  const state = g.statusGroup === 3 ? "in" : g.statusGroup === 4 ? "post" : "pre";
  return res.status(200).json({
    hs: g.homeCompetitor && g.homeCompetitor.score != null ? Number(g.homeCompetitor.score) : null,
    as: g.awayCompetitor && g.awayCompetitor.score != null ? Number(g.awayCompetitor.score) : null,
    clock: g.gameTimeDisplay || null, statusText: g.statusText || null, state,
  });
}

module.exports = async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST" && req.method !== "GET") return res.status(405).json({ error: "method" });
  try {
    const url = new URL(req.url || "/", "https://futbitapp.vercel.app");
    const action = url.searchParams.get("action") || "watch";
    if (action === "games") return await handleGames(req, res, url);
    if (action === "score") return await handleScore(req, res, url);
    if (action === "check") return await handleCheck(req, res);
    if (action === "test") return await handleTest(req, res);
    return await handleWatch(req, res);
  } catch (e) { return res.status(500).json({ error: String(e && e.message || e) }); }
};
