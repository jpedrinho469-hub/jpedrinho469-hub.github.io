const { put, get } = require("@vercel/blob");
const PATH = "futbit-watches.json";
async function loadWatches() {
  try {
    const r = await get(PATH, { access: "private", useCache: false });
    if (!r || r.statusCode !== 200 || !r.stream) return [];
    const text = await new Response(r.stream).text();
    const data = JSON.parse(text || "{}");
    return Array.isArray(data.watches) ? data.watches : [];
  } catch (e) { return []; }
}
async function saveWatches(watches) {
  await put(PATH, JSON.stringify({ watches }), {
    access: "private", addRandomSuffix: false, allowOverwrite: true,
    contentType: "application/json", cacheControlMaxAge: 0,
  });
}
function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-check-secret");
}
module.exports = { loadWatches, saveWatches, cors };
