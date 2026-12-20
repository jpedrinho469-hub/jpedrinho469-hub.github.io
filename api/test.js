const webpush = require("web-push");
const { cors } = require("./_store");
webpush.setVapidDetails("mailto:futbit@futbitapp.vercel.app",
  process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
module.exports = async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  try {
    const b = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    if (!b.subscription || !b.subscription.endpoint) return res.status(400).json({ error: "missing" });
    await new Promise(r => setTimeout(r, 15000));
    await webpush.sendNotification(b.subscription, JSON.stringify({
      title: "🔔 FUTBIT — teste deu certo!",
      body: "Notificação chegou com o site fechado. Agora é só ativar o sininho no jogo que tu quiser.",
      tag: "futbit-teste", url: "/",
    }), { TTL: 3600, urgency: "high" });
    return res.status(200).json({ ok: true });
  } catch (e) { return res.status(500).json({ error: String(e && e.message || e) }); }
};
