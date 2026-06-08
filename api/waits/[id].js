// Vercel Serverless Function: proxy das filas ao vivo (queue-times.com).
// Equivale ao /api/waits/:id do Express (server/index.js), mas para o deploy na Vercel.
// Evita CORS no browser e usa o cache de borda da Vercel (s-maxage) em vez de cache em memoria.
export default async function handler(req, res) {
  const id = String(req.query.id || "").replace(/\D/g, "");
  if (!id) return res.status(400).json({ error: "id invalido" });
  try {
    const r = await fetch(`https://queue-times.com/parks/${id}/queue_times.json`, {
      headers: { "User-Agent": "ExploradorUniversalOrlando/1.0 (uso pessoal)" },
    });
    if (!r.ok) throw new Error(`upstream ${r.status}`);
    const data = await r.json();
    // cache na borda da Vercel por 60s (serve stale por mais 120s enquanto revalida)
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    return res.status(200).json(data);
  } catch (e) {
    // falha na origem -> resposta vazia (o app simplesmente nao mostra filas)
    return res.status(200).json({ lands: [], rides: [] });
  }
}
