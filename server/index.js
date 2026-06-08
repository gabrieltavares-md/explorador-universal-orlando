// Backend Express: serve o frontend (dist) e a API de favoritos.
// Persistencia simples em arquivo JSON (favorites.json), sem deps nativas.
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(__dirname, "favorites.json");
const DIST_DIR = path.join(__dirname, "..", "dist");

const app = express();
app.use(express.json());

const readFavs = () => {
  try {
    const j = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return Array.isArray(j.favorites) ? j.favorites : [];
  } catch {
    return [];
  }
};
const writeFavs = (favs) => {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ favorites: favs }, null, 2));
  } catch (e) {
    console.error("Falha ao salvar favoritos:", e.message);
  }
};

// API
app.get("/api/favorites", (_req, res) => {
  res.json({ favorites: readFavs() });
});

// Proxy de filas ao vivo (queue-times.com) — evita CORS no browser.
// Cache simples em memoria (60s) para nao sobrecarregar a API de origem.
const waitsCache = new Map(); // id -> { at, data }
app.get("/api/waits/:id", async (req, res) => {
  const id = String(req.params.id).replace(/\D/g, "");
  if (!id) return res.status(400).json({ error: "id invalido" });
  const cached = waitsCache.get(id);
  if (cached && Date.now() - cached.at < 60000) return res.json(cached.data);
  try {
    const r = await fetch(`https://queue-times.com/parks/${id}/queue_times.json`, {
      headers: { "User-Agent": "ExploradorUniversalOrlando/1.0 (uso pessoal)" },
    });
    if (!r.ok) throw new Error(`upstream ${r.status}`);
    const data = await r.json();
    waitsCache.set(id, { at: Date.now(), data });
    res.json(data);
  } catch (e) {
    // se a origem falhar, devolve o cache antigo (se houver) ou vazio
    if (cached) return res.json(cached.data);
    console.error("Falha ao buscar filas:", e.message);
    res.json({ lands: [], rides: [] });
  }
});
app.post("/api/favorites", (req, res) => {
  const favs = Array.isArray(req.body?.favorites)
    ? req.body.favorites.filter((x) => typeof x === "string")
    : [];
  writeFavs(favs);
  res.json({ favorites: favs });
});

// Frontend (build do Vite) + fallback SPA
app.use(express.static(DIST_DIR));
app.get("*", (_req, res) => {
  res.sendFile(path.join(DIST_DIR, "index.html"));
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Explorador Universal Orlando rodando na porta ${PORT}`);
});
