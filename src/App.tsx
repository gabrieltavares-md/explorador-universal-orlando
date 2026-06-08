import React, { useState, useMemo, useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Heart, X, ArrowLeft, ExternalLink, Map as MapIcon, List, Utensils,
  Lightbulb, Compass, Satellite, Camera, ZoomIn, CalendarDays, Copy, Check, Route, RollerCoaster, Drama, ShoppingBag,
  Castle, Wand2, Gamepad2, Skull, Ghost, Flame, Zap, Cat, Building2,
  Clapperboard, Glasses, Rocket, Donut, Droplets, Footprints, Landmark,
  Anchor, Ship, Sparkles, Clock, Layers, RefreshCw, ImageOff, type LucideIcon,
} from "lucide-react";

/* =========================================================================
   EXPLORADOR UNIVERSAL ORLANDO  —  feito para Gabriel & Miris
   Navegacao em 3 niveis:
     1) Cards dos parques
     2) Mapa do parque (Ilustrado clicavel / Mapa real OSM / Lista)
     3) Land -> mini-mapa + POIs (atracoes, shows, restaurantes, marcos,
        lojas, experiencias) com filtro por categoria -> fotos na web
   Fotos: Wikimedia Commons (Special:FilePath) | Mapa real: OpenStreetMap
   ========================================================================= */

/* ----------------------------- Tipos ----------------------------------- */
type PoiKind = "ride" | "show" | "dining" | "landmark" | "shop" | "experience";
type Intensity = "thrill" | "family";

interface Poi {
  name: string;
  kind: PoiKind;
  intensity?: Intensity; // apenas para brinquedos (subtag)
  note?: string;
  photoQ?: string;       // termo de busca de fotos (quando o nome nao e ideal)
  img?: string;          // arquivo do Wikimedia Commons (foto real embutida)
  wiki?: string;         // titulo do artigo na Wikipedia EN (busca thumbnail real em runtime)
  queue?: string;        // nome alternativo p/ casar com a API de filas (quando difere do name)
  xy?: { x: number; y: number }; // posicao manual no mini-mapa (%); ancorada na estrutura real
}

interface Land {
  id: string;
  name: string;
  theme: string;
  blurb: string;
  description: string;
  pois: Poi[];
  tip: string;
  photoFile?: string;
  icon: string;
  accent: string;
  accent2: string;
  pos: { x: number; y: number };
  shape?: "loop" | "street"; // tracado do mini-mapa: circuito/praca (loop) ou corredor (street)
}

interface Park {
  id: string;
  name: string;
  shortName: string;
  tagline: string;
  profile: string;
  accent: string;
  accent2: string;
  ratingLabel: string;
  heroFile?: string;
  layout: "lagoon" | "hub";
  lat: number;
  lon: number;
  mapZoom: number;
  queueId?: number;                              // id do parque na API queue-times.com (filas ao vivo)
  bounds: { n: number; s: number; e: number; w: number }; // caixa geografica p/ posicionar as lands no satelite
  lands: Land[];
}

/* ------------------------- Helpers de URL ------------------------------ */
const fileUrl = (file: string, width = 1200) =>
  `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=${width}`;
const filePage = (file: string) =>
  `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`;
const imagesSearch = (q: string) =>
  `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q + " Universal Orlando")}`;

/* ----------------------- Persistencia segura --------------------------- */
/* localStorage encapsulado: persiste no ambiente do usuario (Vercel/local)
   e faz no-op silencioso no preview do Claude (onde storage e bloqueado). */
const FAVS_KEY = "uo-favs-v1";
const safeStore = {
  get(key: string): string | null {
    try { return window.localStorage.getItem(key); } catch { return null; }
  },
  set(key: string, val: string): void {
    try { window.localStorage.setItem(key, val); } catch { /* sandbox: ignora */ }
  },
};
const loadFavs = (): string[] => {
  const raw = safeStore.get(FAVS_KEY);
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; }
  catch { return []; }
};

/* ----------------------- Backend (favoritos) --------------------------- */
/* sincroniza a "Nossa Lista" com o backend Express; cai para localStorage
   se a API estiver indisponivel. */
const FAVS_API = "/api/favorites";
const apiGetFavs = async (): Promise<string[] | null> => {
  try {
    const r = await fetch(FAVS_API);
    if (!r.ok) return null;
    const j = await r.json();
    return Array.isArray(j?.favorites) ? j.favorites.filter((x: unknown) => typeof x === "string") : null;
  } catch { return null; }
};
const apiSaveFavs = async (favs: string[]): Promise<void> => {
  try {
    await fetch(FAVS_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favorites: favs }),
    });
  } catch { /* offline: o localStorage ja guardou */ }
};

/* ------------------- Posicao geografica das lands ---------------------- */
/* converte a posicao (pos.x/pos.y em %) na caixa geografica do parque ->
   [lat, lon] reais, p/ marcar a land sobre a imagem de satelite. */
const landLatLon = (park: Park, land: Land): [number, number] => {
  const b = park.bounds;
  const lon = b.w + (land.pos.x / 100) * (b.e - b.w);
  const lat = b.n - (land.pos.y / 100) * (b.n - b.s);
  return [lat, lon];
};

/* ----------------------- Filas ao vivo (queue-times) ------------------- */
/* busca via proxy do proprio Express (/api/waits/:id) p/ evitar CORS.
   chave = nome do brinquedo normalizado (sem TM/(R), minusculo, alfanumerico). */
interface WaitInfo { wait: number; open: boolean }
type WaitMap = Record<string, WaitInfo>;
const normRide = (s: string) =>
  s.toLowerCase().replace(/[™®©]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const apiGetWaits = async (queueId: number): Promise<WaitMap | null> => {
  try {
    const r = await fetch(`/api/waits/${queueId}`);
    if (!r.ok) return null;
    const j = await r.json();
    const lands = Array.isArray(j?.lands) ? j.lands : [];
    const loose = Array.isArray(j?.rides) ? j.rides : [];
    const rides = [...lands.flatMap((l: { rides?: unknown[] }) => l.rides ?? []), ...loose] as {
      name?: string; wait_time?: number; is_open?: boolean;
    }[];
    const map: WaitMap = {};
    for (const ri of rides) {
      if (!ri?.name) continue;
      map[normRide(ri.name)] = { wait: Number(ri.wait_time) || 0, open: !!ri.is_open };
    }
    return map;
  } catch { return null; }
};
/* casa um brinquedo com a fila: match exato -> inclusao mutua, ignorando "single rider". */
const waitFor = (name: string, waits: WaitMap | null): WaitInfo | null => {
  if (!waits) return null;
  const key = normRide(name);
  if (waits[key]) return waits[key];
  const hit = Object.keys(waits)
    .filter((k) => !k.includes("single rider"))
    .find((k) => k.includes(key) || key.includes(k));
  return hit ? waits[hit] : null;
};

/* ----------------------- Fotos reais (Wikipedia) ----------------------- */
/* imagem principal do artigo na Wikipedia EN (REST tem CORS liberado).
   cacheia por titulo; titulo inexistente -> null (cai no placeholder, nunca quebra). */
interface WikiImg { thumb: string; full: string }
const wikiCache = new Map<string, WikiImg | null>();
const fetchWikiImg = async (title: string): Promise<WikiImg | null> => {
  if (wikiCache.has(title)) return wikiCache.get(title) ?? null;
  try {
    const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
    if (!r.ok) { wikiCache.set(title, null); return null; }
    const j = await r.json();
    const thumb: string | null = j?.thumbnail?.source ?? null;
    const res: WikiImg | null = thumb ? { thumb, full: j?.originalimage?.source ?? thumb } : null;
    wikiCache.set(title, res);
    return res;
  } catch { wikiCache.set(title, null); return null; }
};

/* distribui N pins (em %) dentro do mini-mapa da land */
const pinPositions = (n: number): { x: number; y: number }[] => {
  if (n <= 0) return [];
  if (n === 1) return [{ x: 50, y: 47 }];
  const cx = 50, cy = 50, rx = 34, ry = 27;
  return Array.from({ length: n }, (_, i) => {
    const ang = ((-90 + (360 / n) * i) * Math.PI) / 180;
    return { x: cx + rx * Math.cos(ang), y: cy + ry * Math.sin(ang) };
  });
};

/* ----------------------- Categorias de POI ----------------------------- */
const POI_KINDS: Record<PoiKind, { label: string; color: string; emoji: string; Icon: LucideIcon }> = {
  ride:       { label: "Atracao",     color: "#ef4444", emoji: "🎢", Icon: RollerCoaster },
  show:       { label: "Show",        color: "#a855f7", emoji: "🎭", Icon: Drama },
  dining:     { label: "Restaurante", color: "#f59e0b", emoji: "🍽️", Icon: Utensils },
  landmark:   { label: "Marco",       color: "#06b6d4", emoji: "🏛️", Icon: Landmark },
  shop:       { label: "Loja",        color: "#ec4899", emoji: "🛍️", Icon: ShoppingBag },
  experience: { label: "Experiencia", color: "#10b981", emoji: "✨", Icon: Sparkles },
};
const KIND_ORDER: PoiKind[] = ["ride", "landmark", "show", "experience", "dining", "shop"];

const INTENSITY: Record<Intensity, { label: string; color: string }> = {
  thrill: { label: "Radical", color: "#ef4444" },
  family: { label: "Familia", color: "#22c55e" },
};

/* --------------------- Icones das LANDS (mapa) ------------------------- */
const ICONS: Record<string, LucideIcon> = {
  Castle, Wand2, Gamepad2, Skull, Ghost, Flame, Zap, Cat, Building2,
  Clapperboard, Glasses, Rocket, Donut, Droplets, Footprints, Landmark,
  Anchor, Ship, Sparkles,
};
const iconOf = (k: string): LucideIcon => ICONS[k] ?? Sparkles;

/* ----------- Curadoria de fotos reais (POI -> artigo Wikipedia) -------- */
/* mapa central: nome exato do POI -> titulo do artigo na Wikipedia EN.
   o PoiThumb busca a imagem principal do artigo. cobre os headliners e marcos;
   o resto cai num placeholder tematico (e da p/ expandir so adicionando aqui). */
const POI_WIKI: Record<string, string> = {
  // Universal Studios Florida
  "The Bourne Stuntacular": "The Bourne Stuntacular",
  "Universal Orlando's Horror Make-Up Show": "Universal Orlando's Horror Make-Up Show",
  "Despicable Me Minion Mayhem": "Despicable Me: Minion Mayhem",
  "Revenge of the Mummy": "Revenge of the Mummy",
  "Transformers: The Ride 3-D": "Transformers: The Ride",
  "Race Through New York Starring Jimmy Fallon": "Race Through New York Starring Jimmy Fallon",
  "Fast & Furious – Supercharged": "Fast & Furious: Supercharged",
  "Harry Potter and the Escape from Gringotts": "Harry Potter and the Escape from Gringotts",
  "Hogwarts Express – King's Cross": "Hogwarts Express (Universal Orlando Resort)",
  "Men in Black: Alien Attack": "Men in Black: Alien Attack",
  "The Simpsons Ride": "The Simpsons Ride",
  // Islands of Adventure
  "The Incredible Hulk Coaster": "The Incredible Hulk Coaster",
  "The Amazing Adventures of Spider-Man": "The Amazing Adventures of Spider-Man",
  "Doctor Doom's Fearfall": "Doctor Doom's Fearfall",
  "Storm Force Accelatron": "Storm Force Accelatron",
  "Dudley Do-Right's Ripsaw Falls": "Dudley Do-Right's Ripsaw Falls",
  "Popeye & Bluto's Bilge-Rat Barges": "Popeye & Bluto's Bilge-Rat Barges",
  "Skull Island: Reign of Kong": "Skull Island: Reign of Kong",
  "Jurassic World VelociCoaster": "Jurassic World VelociCoaster",
  "Jurassic Park River Adventure": "Jurassic Park River Adventure",
  "Hagrid's Magical Creatures Motorbike Adventure": "Hagrid's Magical Creatures Motorbike Adventure",
  "Harry Potter and the Forbidden Journey": "Harry Potter and the Forbidden Journey",
  "Flight of the Hippogriff": "Flight of the Hippogriff",
  "Hogwarts Express – Hogsmeade": "Hogwarts Express (Universal Orlando Resort)",
  "Poseidon's Fury": "Poseidon's Fury",
  "Castelo de Hogwarts": "The Wizarding World of Harry Potter (Islands of Adventure)",
  "The Cat in the Hat": "The Cat in the Hat (ride)",
  "One Fish, Two Fish, Red Fish, Blue Fish": "One Fish, Two Fish, Red Fish, Blue Fish (ride)",
  "Caro-Seuss-el": "Caro-Seuss-el",
  "The High in the Sky Seuss Trolley Train Ride": "The High in the Sky Seuss Trolley Train Ride!",
  // Epic Universe
  "Stardust Racers": "Stardust Racers",
  "Mario Kart: Bowser's Challenge": "Mario Kart: Bowser's Challenge",
  "Yoshi's Adventure": "Yoshi's Adventure",
  "Harry Potter and the Battle at the Ministry": "Harry Potter and the Battle at the Ministry",
};
const wikiOf = (poi: Poi): string | undefined => poi.wiki ?? POI_WIKI[poi.name];

/* fallback de foto do hero das lands sem photoFile (land.id -> artigo Wikipedia) */
const LAND_WIKI: Record<string, string> = {
  "usf-minion": "Despicable Me: Minion Mayhem",
  "usf-worldexpo": "Men in Black: Alien Attack",
  "ioa-toonlagoon": "Toon Lagoon",
  "ioa-lostcontinent": "The Lost Continent (Islands of Adventure)",
  "ioa-seuss": "Seuss Landing",
};

/* -------------------- Lightbox (visor de imagens) --------------------- */
interface LightboxData {
  src: string;
  title?: string;
  subtitle?: string;
  href?: string;
  hrefLabel?: string;
}
const LightboxCtx = React.createContext<(d: LightboxData | null) => void>(() => {});
const useLightbox = () => React.useContext(LightboxCtx);

/* =========================== DADOS ===================================== */
const PARK_USF: Park = {
  id: "usf", name: "Universal Studios Florida", shortName: "Studios",
  tagline: "As ruas do cinema ganham vida",
  profile: "Simuladores, atracoes cinematograficas e Diagon Alley",
  accent: "#fbbf24", accent2: "#b45309", ratingLabel: "★ 4.7",
  heroFile: "Universal Studios, Orlando, Florida- Entryway Arch at Plaza of the Stars.jpg",
  layout: "lagoon", lat: 28.4794, lon: -81.4685, mapZoom: 16, queueId: 65,
  bounds: { n: 28.4828, s: 28.4762, e: -81.4650, w: -81.4720 },
  lands: [
    {
      id: "usf-hollywood", name: "Hollywood", theme: "Era de ouro do cinema",
      blurb: "Entrada e fachadas classicas de estudio",
      description: "A primeira area apos a entrada, com fachadas que evocam a Hollywood classica, lojas e shows ao vivo. Tambem e palco de encontros com personagens.",
      pois: [
        { name: "The Bourne Stuntacular", kind: "show", note: "espetaculo de dubles ao vivo" },
        { name: "Universal Orlando's Horror Make-Up Show", kind: "show", note: "efeitos especiais com humor" },
        { name: "Universal Globe (fonte da entrada)", kind: "landmark", note: "o globo giratorio classico da Universal", photoQ: "Universal Studios Florida globe entrance" },
        { name: "Plaza of the Stars Arch", kind: "landmark", note: "arco de entrada do parque", photoQ: "Plaza of the Stars arch Universal Studios" },
        { name: "Universal Studios Store", kind: "shop", note: "a maior loja do parque" },
        { name: "Mel's Drive-In", kind: "dining", note: "diner anos 1950" },
        { name: "Schwab's Pharmacy", kind: "dining", note: "sorvetes e lanches" },
      ],
      tip: "Otima para shows a tarde e fotos classicas sob o arco do Plaza of the Stars.",
      photoFile: "Universal Studios, Orlando, Florida- Entryway Arch at Plaza of the Stars.jpg",
      icon: "Clapperboard", accent: "#f59e0b", accent2: "#7c2d12", pos: { x: 50, y: 87 },
    },
    {
      id: "usf-minion", name: "Minion Land", theme: "Meu Malvado Favorito (Illumination)",
      blurb: "Minions, energia e humor perto da entrada",
      description: "Reimaginada em 2023 sobre a antiga Production Central, e dedicada ao universo dos Minions, com atracoes de simulador e jogo interativo.",
      pois: [
        { name: "Despicable Me Minion Mayhem", kind: "ride", intensity: "family", note: "simulador de movimento" },
        { name: "Illumination's Villain-Con Minion Blast", kind: "ride", intensity: "family", note: "jogo de tiro interativo" },
        { name: "Casa do Gru (fachada)", kind: "landmark", note: "a casa do vilao — fachada da atracao", photoQ: "Gru house Minion Land Universal" },
        { name: "Super Silly Stuff", kind: "shop", note: "loja tematica dos Minions" },
        { name: "Minion Cafe", kind: "dining" },
        { name: "Bake My Day", kind: "dining", note: "doces coloridos" },
      ],
      tip: "Lota cedo — as duas atracoes acumulam fila nos primeiros 30 min. Va no rope drop ou ao fim do dia.",
      photoFile: "Minion Land.jpg",
      icon: "Glasses", accent: "#fde047", accent2: "#2563eb", pos: { x: 22, y: 76 },
    },
    {
      id: "usf-newyork", name: "New York", theme: "Manhattan cinematografica",
      blurb: "Revenge of the Mummy e Transformers",
      description: "Reproduz ruas de Nova York e abriga dois headliners do parque, alem de fachadas extremamente detalhadas.",
      pois: [
        { name: "Revenge of the Mummy", kind: "ride", intensity: "thrill", note: "coaster indoor — referencia do genero" },
        { name: "Transformers: The Ride 3-D", kind: "ride", intensity: "thrill", note: "simulador de alta intensidade" },
        { name: "Race Through New York Starring Jimmy Fallon", kind: "ride", intensity: "family" },
        { name: "Fachadas cenograficas de Nova York", kind: "landmark", note: "ruas que recriam Manhattan", photoQ: "New York facades Universal Studios Florida" },
        { name: "Finnegan's Bar & Grill", kind: "dining", note: "pub irlandes" },
        { name: "Louie's Italian Restaurant", kind: "dining" },
      ],
      tip: "Revenge of the Mummy e uma das melhores montanhas-russas indoor que existem — pegue cedo.",
      photoFile: "Revenge of the Mummy (Universal Studios Florida) facade.jpg",
      icon: "Building2", accent: "#64748b", accent2: "#1e293b", pos: { x: 12, y: 50 },
    },
    {
      id: "usf-sanfrancisco", name: "San Francisco", theme: "Orla de Sao Francisco",
      blurb: "Area tranquila e jantar a beira da lagoa",
      description: "Uma area menor, conhecida pela orla e pelos restaurantes com vista para a lagoa central. Abriga uma atracao da franquia Fast & Furious.",
      pois: [
        { name: "Fast & Furious – Supercharged", kind: "ride", intensity: "family", note: "ride de tela com efeitos" },
        { name: "Orla de San Francisco (Fisherman's Wharf)", kind: "landmark", note: "cenografia da orla", photoQ: "San Francisco waterfront Universal Studios Florida" },
        { name: "Lombard's Seafood Grille", kind: "dining", note: "frutos do mar, vista da lagoa" },
        { name: "Chez Alcatraz", kind: "dining", note: "bar a beira-lagoa" },
        { name: "San Francisco Pastry Co.", kind: "dining" },
      ],
      tip: "Melhor lugar para um jantar com vista da lagoa — Lombard's e o destaque.",
      icon: "Ship", accent: "#0ea5e9", accent2: "#0c4a6e", pos: { x: 26, y: 20 },
    },
    {
      id: "usf-diagon", name: "Wizarding World – Diagon Alley", theme: "Harry Potter (Londres magica)",
      blurb: "O coracao emocional do parque",
      description: "Uma rua bruxesca escondida atras da Londres trouxa, ancorada pelo banco Gringotts. Varinhas interativas acionam feiticos por toda a area.",
      pois: [
        { name: "Harry Potter and the Escape from Gringotts", kind: "ride", intensity: "thrill", note: "dark ride multissensorial" },
        { name: "Hogwarts Express – King's Cross", kind: "ride", intensity: "family", note: "conecta a Hogsmeade (Park-to-Park)" },
        { name: "Dragao do Gringotts", kind: "landmark", note: "no topo do banco — cospe fogo periodicamente", photoQ: "Gringotts dragon Diagon Alley fire" },
        { name: "Knockturn Alley", kind: "landmark", note: "beco sombrio escondido", photoQ: "Knockturn Alley Diagon Alley Universal" },
        { name: "Ollivanders – escolha da varinha", kind: "experience", note: "cerimonia da varinha" },
        { name: "Weasleys' Wizard Wheezes", kind: "shop", note: "logros dos gemeos Weasley" },
        { name: "Borgin and Burkes", kind: "shop", note: "Artes das Trevas (Knockturn Alley)" },
        { name: "The Leaky Cauldron", kind: "dining", note: "comida britanica" },
        { name: "Florean Fortescue's Ice-Cream", kind: "dining", note: "sorvetes tematicos" },
        { name: "Eternelle's Elixir (Butterbeer)", kind: "dining", note: "Butterbeer e elixires" },
      ],
      tip: "Reserve tempo extra: a imersao e absurda. Pegue Gringotts cedo e teste a varinha nos pontos de feitico de Knockturn Alley.",
      photoFile: "Knockturn Alley of Diagon Alley.JPG",
      icon: "Wand2", accent: "#7c3aed", accent2: "#2e1065", pos: { x: 52, y: 12 },
    },
    {
      id: "usf-worldexpo", name: "World Expo", theme: "Futurismo / Men in Black",
      blurb: "Men in Black: Alien Attack",
      description: "Area de estetica futurista cujo destaque e um jogo interativo onde voce dispara contra aliens a bordo de um veiculo.",
      pois: [
        { name: "Men in Black: Alien Attack", kind: "ride", intensity: "family", note: "jogo interativo, diversao sem sustos" },
        { name: "Opcoes rapidas (quick service)", kind: "dining", photoQ: "World Expo food Universal Studios Florida" },
      ],
      tip: "Boa para descontrair entre rides intensas. Banheiros aqui costumam ser os menos cheios do parque.",
      photoFile: "Men in Black Alien Attack facade.jpg",
      icon: "Rocket", accent: "#94a3b8", accent2: "#0f172a", pos: { x: 76, y: 22 },
    },
    {
      id: "usf-springfield", name: "Springfield U.S.A.", theme: "Os Simpsons",
      blurb: "A cidade de Homer ganha vida",
      description: "A cidade ficticia dos Simpsons recriada com Moe's Tavern, Kwik-E-Mart e o iconico Lard Lad. O destaque e um simulador em domo IMAX.",
      pois: [
        { name: "The Simpsons Ride", kind: "ride", intensity: "family", note: "simulador em domo IMAX" },
        { name: "Kang & Kodos' Twirl 'n' Hurl", kind: "ride", intensity: "family" },
        { name: "Lard Lad (estatua do donut)", kind: "landmark", note: "estatua gigante segurando um donut", photoQ: "Lard Lad statue Springfield Universal" },
        { name: "Kwik-E-Mart", kind: "shop", note: "a loja-conveniencia do Apu" },
        { name: "Krusty Burger", kind: "dining" },
        { name: "Moe's Tavern (Duff Beer)", kind: "dining", note: "peca um Flaming Moe" },
        { name: "Lard Lad Donuts", kind: "dining", note: "o donut rosa gigante" },
        { name: "Bumblebee Man's Taco Truck", kind: "dining" },
      ],
      tip: "Para fas da serie: coma no Fast Food Boulevard e peca um Flaming Moe no Moe's Tavern.",
      icon: "Donut", accent: "#f59e0b", accent2: "#1e3a8a", pos: { x: 88, y: 50 },
    },
    {
      id: "usf-dreamworks", name: "DreamWorks Land", theme: "Shrek, Trolls, Kung Fu Panda",
      blurb: "Foco em familias e criancas",
      description: "Area mais nova (substituiu a KidZone) dedicada as franquias DreamWorks, com rides suaves, areas de brincar e encontros com personagens.",
      pois: [
        { name: "Atracoes e play areas DreamWorks", kind: "experience", note: "rides suaves e areas de brincar", photoQ: "DreamWorks Land Universal Orlando" },
        { name: "Encontros com personagens", kind: "experience", note: "Shrek, Trolls, Kung Fu Panda", photoQ: "DreamWorks Land characters Universal" },
        { name: "Quiosques e opcoes rapidas", kind: "dining", photoQ: "DreamWorks Land food Universal" },
      ],
      tip: "Zona de planejamento importante se a viagem incluir criancas pequenas.",
      icon: "Sparkles", accent: "#65a30d", accent2: "#14532d", pos: { x: 74, y: 78 },
    },
  ],
};

const PARK_IOA: Park = {
  id: "ioa", name: "Universal Islands of Adventure", shortName: "Islands",
  tagline: "O parque das montanhas-russas",
  profile: "Coasters de classe mundial, Hogsmeade e Jurassic Park",
  accent: "#10b981", accent2: "#065f46", ratingLabel: "★ 4.7",
  heroFile: "Universal-Islands-of-Adventure-Harry-Potter-Castle-8892i.jpg",
  layout: "lagoon", lat: 28.4717, lon: -81.4702, mapZoom: 16, queueId: 64,
  bounds: { n: 28.4752, s: 28.4683, e: -81.4662, w: -81.4740 },
  lands: [
    {
      id: "ioa-portofentry", name: "Port of Entry", theme: "Bazar de boas-vindas",
      blurb: "A entrada — lojas e o farol",
      description: "O portico de entrada em estilo bazar, com lojas, padaria e o restaurante Confisco Grille. E onde o dia comeca.",
      pois: [
        { name: "Pharos Lighthouse (farol)", kind: "landmark", note: "o farol que marca a entrada", photoQ: "Port of Entry lighthouse Islands of Adventure" },
        { name: "Islands of Adventure Trading Company", kind: "shop", note: "a maior loja do parque" },
        { name: "Confisco Grille", kind: "dining", note: "cardapio variado" },
        { name: "Croissant Moon Bakery", kind: "dining" },
        { name: "Cinnabon", kind: "dining" },
      ],
      tip: "Nao corra na entrada. Baixe o app Universal Orlando — mapa, GPS e filas em tempo real.",
      photoFile: "Universal-Islands-of-Adventure-Lighthouse-9068.jpg",
      icon: "Anchor", accent: "#ca8a04", accent2: "#422006", pos: { x: 50, y: 87 },
    },
    {
      id: "ioa-marvel", name: "Marvel Super Hero Island", theme: "Quadrinhos Marvel",
      blurb: "Hulk, Spider-Man e Doctor Doom",
      description: "Ambientada como uma HQ da Marvel (cores vibrantes e angulos exagerados), reune quatro atracoes, incluindo dois headliners de coaster e dark ride.",
      pois: [
        { name: "The Incredible Hulk Coaster", kind: "ride", intensity: "thrill", note: "lancamento e inversoes" },
        { name: "The Amazing Adventures of Spider-Man", kind: "ride", intensity: "thrill", note: "dark ride 3-D aclamada" },
        { name: "Doctor Doom's Fearfall", kind: "ride", intensity: "thrill", note: "torre de 61 m" },
        { name: "Storm Force Accelatron", kind: "ride", intensity: "family", note: "xicaras giratorias" },
        { name: "Estatuas dos super-herois", kind: "landmark", note: "estatuas e fachadas estilo HQ", photoQ: "Marvel Super Hero Island statues" },
        { name: "Comic Book Shop", kind: "shop", note: "quadrinhos e colecionaveis" },
        { name: "Cafe 4", kind: "dining", note: "pizza e massa" },
        { name: "Captain America Diner", kind: "dining" },
      ],
      tip: "Hulk e Spider-Man sao headliners. No Hulk, armarios sao obrigatorios (politica rigida de itens soltos).",
      photoFile: "Marvel Super Hero Island 2.jpg",
      icon: "Zap", accent: "#dc2626", accent2: "#1e3a8a", pos: { x: 20, y: 74 },
    },
    {
      id: "ioa-toonlagoon", name: "Toon Lagoon", theme: "Tirinhas de quadrinhos",
      blurb: "Voce VAI se molhar",
      description: "Homenagem as tirinhas classicas (Popeye, Dudley Do-Right), com duas atracoes aquaticas garantidoras de roupa encharcada.",
      pois: [
        { name: "Dudley Do-Right's Ripsaw Falls", kind: "ride", intensity: "family", note: "queda d'agua — molha" },
        { name: "Popeye & Bluto's Bilge-Rat Barges", kind: "ride", intensity: "family", note: "boia em corredeiras — encharca" },
        { name: "Estatua do Popeye", kind: "landmark", note: "marco fotografico da area", photoQ: "Popeye statue Toon Lagoon" },
        { name: "Blondie's", kind: "dining", note: "sanduiches Dagwood" },
        { name: "Comic Strip Cafe", kind: "dining" },
        { name: "Wimpy's", kind: "dining", note: "hamburgueres" },
      ],
      tip: "Capa de chuva ou poncho ajudam muito. Guarde o celular em saco impermeavel.",
      photoFile: "Islands of Adventure - Toon Lagoon (15801661201).jpg",
      icon: "Droplets", accent: "#06b6d4", accent2: "#0e7490", pos: { x: 11, y: 46 },
    },
    {
      id: "ioa-skullisland", name: "Skull Island: Reign of Kong", theme: "King Kong",
      blurb: "Expedicao a ilha de Kong",
      description: "Uma area imersiva ancorada por uma unica atracao: um veiculo de expedicao encara criaturas hostis e o proprio Kong em cenas intensas.",
      pois: [
        { name: "Skull Island: Reign of Kong", kind: "ride", intensity: "family", note: "dark ride — cenas intensas" },
        { name: "Portao do templo (Skull Island)", kind: "landmark", note: "o portao monumental de entrada", photoQ: "Skull Island Reign of Kong temple entrance" },
      ],
      tip: "Pode assustar criancas pequenas (criaturas e sustos). Avalie antes de entrar com os pequenos.",
      icon: "Skull", accent: "#3f3f46", accent2: "#18181b", pos: { x: 26, y: 18 },
    },
    {
      id: "ioa-jurassic", name: "Jurassic Park", theme: "Jurassic Park / Jurassic World",
      blurb: "VelociCoaster — entre as melhores do mundo",
      description: "A ilha dos dinossauros, com a aclamada VelociCoaster (155 ft, ~113 km/h, 4 inversoes) e atracoes para todas as idades.",
      pois: [
        { name: "Jurassic World VelociCoaster", kind: "ride", intensity: "thrill", note: "2 lancamentos, 4 inversoes" },
        { name: "Jurassic Park River Adventure", kind: "ride", intensity: "family", note: "reabertura prevista p/ nov/2026" },
        { name: "Raptor Encounter", kind: "experience", note: "encontro cara a cara com um Velociraptor", photoQ: "Raptor Encounter Jurassic Park Universal" },
        { name: "Jurassic Park Arch (portao)", kind: "landmark", note: "o iconico portao do filme", photoQ: "Jurassic Park gates Islands of Adventure" },
        { name: "Jurassic Outfitters", kind: "shop", note: "loja tematica" },
        { name: "Thunder Falls Terrace", kind: "dining", note: "grelhados, vista da queda" },
        { name: "Pizza Predattoria", kind: "dining" },
      ],
      tip: "VelociCoaster logo apos Hagrid's, no rope drop. Armarios obrigatorios. Confira a reabertura do River Adventure (~nov/2026).",
      photoFile: "Islands of Adventure Orlando (51149417278).jpg",
      icon: "Footprints", accent: "#16a34a", accent2: "#14532d", pos: { x: 50, y: 11 },
    },
    {
      id: "ioa-hogsmeade", name: "Wizarding World – Hogsmeade", theme: "Harry Potter (vila + Hogwarts)",
      blurb: "O castelo de Hogwarts e Hagrid's",
      description: "A vila bruxesca nevada ao pe do castelo de Hogwarts. Reune a ride mais concorrida do parque e a passagem pelo interior do castelo.",
      pois: [
        { name: "Hagrid's Magical Creatures Motorbike Adventure", kind: "ride", intensity: "thrill", note: "7 lancamentos, ~80 km/h" },
        { name: "Harry Potter and the Forbidden Journey", kind: "ride", intensity: "thrill", note: "dentro do castelo" },
        { name: "Flight of the Hippogriff", kind: "ride", intensity: "family", note: "coaster familia" },
        { name: "Hogwarts Express – Hogsmeade", kind: "ride", intensity: "family" },
        { name: "Castelo de Hogwarts", kind: "landmark", note: "o marco mais fotografado do parque", photoQ: "Hogwarts Castle Islands of Adventure" },
        { name: "Ollivanders (Hogsmeade)", kind: "experience", note: "cerimonia da varinha" },
        { name: "Honeydukes", kind: "shop", note: "doces bruxos (sapos de chocolate)" },
        { name: "Three Broomsticks", kind: "dining", note: "comida britanica" },
        { name: "Hog's Head Pub (Butterbeer)", kind: "dining", note: "Butterbeer" },
      ],
      tip: "Hagrid's e o alvo no 1 no Early Park Admission / rope drop. Melhor foto do castelo: na ponte de madeira da entrada.",
      photoFile: "Universal-Islands-of-Adventure-Harry-Potter-Castle-8892i.jpg",
      icon: "Castle", accent: "#6366f1", accent2: "#1e1b4b", pos: { x: 76, y: 20 },
    },
    {
      id: "ioa-lostcontinent", name: "The Lost Continent", theme: "Mito e misterio antigos",
      blurb: "Poseidon's Fury e o Mythos",
      description: "Area de estetica mitica e arquitetura ancestral. Abriga um show de efeitos e um dos restaurantes mais premiados de parques tematicos.",
      pois: [
        { name: "Poseidon's Fury", kind: "show", note: "show de efeitos especiais" },
        { name: "Mystic Fountain (fonte falante)", kind: "landmark", note: "fonte interativa que conversa e molha", photoQ: "Mystic Fountain Lost Continent" },
        { name: "Mythos Restaurant", kind: "dining", note: "premiado — vale reservar" },
        { name: "Fire-Eater's Grill", kind: "dining" },
      ],
      tip: "Mythos e referencia de gastronomia em parque — vale reservar com antecedencia.",
      photoFile: "The Lost Continent 04.jpg",
      icon: "Landmark", accent: "#0d9488", accent2: "#134e4a", pos: { x: 88, y: 48 },
    },
    {
      id: "ioa-seuss", name: "Seuss Landing", theme: "Dr. Seuss",
      blurb: "Cores e diversao para todas as idades",
      description: "Um mundo ludico inspirado nos livros do Dr. Seuss, onde 'nao existem linhas retas'. Perfeito para familias.",
      pois: [
        { name: "The Cat in the Hat", kind: "ride", intensity: "family", note: "dark ride classica" },
        { name: "One Fish, Two Fish, Red Fish, Blue Fish", kind: "ride", intensity: "family" },
        { name: "Caro-Seuss-el", kind: "ride", intensity: "family", note: "carrossel de criaturas Seuss" },
        { name: "The High in the Sky Seuss Trolley Train Ride", kind: "ride", intensity: "family" },
        { name: "Arquitetura curva do Dr. Seuss", kind: "landmark", note: "nenhuma linha reta — marco visual", photoQ: "Seuss Landing architecture Islands of Adventure" },
        { name: "Circus McGurkus Cafe Stoo-pendous", kind: "dining" },
        { name: "Green Eggs and Ham Cafe", kind: "dining", note: "o famoso green eggs and ham" },
      ],
      tip: "Rivaliza com a Minion Land em encanto para criancas. The Cat in the Hat e o classico imperdivel.",
      photoFile: "Seuss Landing 03.jpg",
      icon: "Cat", accent: "#ec4899", accent2: "#7e22ce", pos: { x: 74, y: 76 },
    },
  ],
};

const PARK_EPIC: Park = {
  id: "epic", name: "Universal Epic Universe", shortName: "Epic",
  tagline: "O parque mais imersivo ja construido",
  profile: "5 mundos isolados por portais a partir do Celestial Park",
  accent: "#8b5cf6", accent2: "#4338ca", ratingLabel: "✦ NOVO · 2025",
  heroFile: "Chronos Tower Front Epic Universe.jpg", layout: "hub", lat: 28.4408, lon: -81.4479, mapZoom: 15, queueId: 334,
  bounds: { n: 28.4448, s: 28.4368, e: -81.4438, w: -81.4520 },
  lands: [
    {
      id: "epic-celestial", name: "Celestial Park", theme: "Hub central cosmico (tema original Universal)",
      blurb: "O hub — jardins, fontes e Stardust Racers",
      description: "O coracao do parque: jardins, lagos e fontes que 'devolvem o parque ao parque tematico'. Daqui partem os portais para os outros quatro mundos.",
      pois: [
        { name: "Stardust Racers", kind: "ride", intensity: "thrill", note: "coaster de lancamento duplo, ~100 km/h", xy: { x: 18, y: 32 } },
        { name: "Constellation Carousel", kind: "ride", intensity: "family", note: "carrossel tematico Via Lactea", xy: { x: 50, y: 72 } },
        { name: "Astronomica", kind: "experience", note: "area de agua infantil (bussola gigante)", xy: { x: 80, y: 50 } },
        { name: "Fontes coreografadas do Celestial Park", kind: "landmark", note: "o coracao cenico do parque", photoQ: "Celestial Park fountains Epic Universe", xy: { x: 50, y: 46 } },
        { name: "Atlantic", kind: "dining", note: "frutos do mar (fine dining)", xy: { x: 26, y: 64 } },
        { name: "Blue Dragon", kind: "dining", note: "pan-asiatico", xy: { x: 74, y: 70 } },
        { name: "Pizza Moon", kind: "dining", xy: { x: 82, y: 28 } },
      ],
      tip: "Faca de noite — a iluminacao e deslumbrante. Stardust Racers e imperdivel para quem curte coaster.",
      photoFile: "Celestial Park.jpg",
      icon: "Sparkles", accent: "#6d28d9", accent2: "#4338ca", pos: { x: 50, y: 50 }, shape: "street",
    },
    {
      id: "epic-nintendo", name: "Super Nintendo World", theme: "Mario, Donkey Kong & cia.",
      blurb: "Entre no cano verde do Reino do Cogumelo",
      description: "Um mundo Nintendo jogavel de verdade, com pulseiras Power-Up Band que registram moedas e minigames pela area toda.",
      pois: [
        { name: "Mario Kart: Bowser's Challenge", kind: "ride", intensity: "family", note: "dark ride com realidade aumentada", xy: { x: 70, y: 32 } },
        { name: "Mine-Cart Madness", kind: "ride", intensity: "thrill", note: "coaster Donkey Kong (Boom Coaster)", xy: { x: 84, y: 54 } },
        { name: "Yoshi's Adventure", kind: "ride", intensity: "family", xy: { x: 32, y: 40 } },
        { name: "Peach's Castle (fachada)", kind: "landmark", note: "fachada iconica ao fundo, elevada", photoQ: "Peach Castle Super Nintendo World", xy: { x: 40, y: 22 } },
        { name: "Bowser's Castle (fachada)", kind: "landmark", note: "abriga o Mario Kart (ao fundo)", photoQ: "Bowser Castle Super Nintendo World", xy: { x: 66, y: 22 } },
        { name: "Power-Up Band (moedas e minigames)", kind: "experience", note: "pulseira interativa pela land", xy: { x: 50, y: 50 } },
        { name: "1-Up Factory", kind: "shop", note: "loja oficial da area", xy: { x: 24, y: 64 } },
        { name: "Toadstool Cafe", kind: "dining", note: "pratos tematicos a la carte", xy: { x: 58, y: 70 } },
        { name: "Yoshi's Snack Island", kind: "dining", xy: { x: 80, y: 72 } },
      ],
      tip: "Rope-drop aqui pelo Mario Kart. Use a Power-Up Band para jogar e ative Mine-Cart Madness cedo (fila costuma passar de 2h).",
      photoFile: "Entrance to Super Nintendo World.jpg",
      icon: "Gamepad2", accent: "#ef4444", accent2: "#15803d", pos: { x: 20, y: 62 }, shape: "loop",
    },
    {
      id: "epic-berk", name: "How to Train Your Dragon – Isle of Berk", theme: "Como Treinar o Seu Dragao",
      blurb: "A maior e mais family-friendly das lands",
      description: "Uma vila Viking 'viva', considerada a maior e mais voltada a familia do Epic, com dragoes por toda parte e gastronomia que viralizou.",
      pois: [
        { name: "Hiccup's Wing Gliders", kind: "ride", intensity: "family", note: "coaster familia lancado", xy: { x: 28, y: 34 } },
        { name: "Dragon Racer's Rally", kind: "ride", intensity: "thrill", note: "flat ride Sky Fly", xy: { x: 72, y: 32 } },
        { name: "Fyre Drill", kind: "ride", intensity: "family", note: "barco interativo (na agua)", xy: { x: 50, y: 26 } },
        { name: "Vila Viking de Berk", kind: "landmark", note: "vila central, sobre a lagoa", photoQ: "Isle of Berk Epic Universe", xy: { x: 50, y: 54 } },
        { name: "Spit Fyre Grill", kind: "dining", note: "o PB&J Mac & Cheese viralizou", xy: { x: 28, y: 68 } },
        { name: "Mead Hall", kind: "dining", xy: { x: 72, y: 68 } },
      ],
      tip: "Experimente o PB&J Mac & Cheese do Spit Fyre Grill — virou febre. Otima land para equilibrar o dia com a familia.",
      photoFile: "How to Train Your Dragon - Isle of Berk - 54563945175.jpg",
      icon: "Flame", accent: "#0ea5e9", accent2: "#c2410c", pos: { x: 79, y: 30 }, shape: "loop",
    },
    {
      id: "epic-ministry", name: "Wizarding World – Ministry of Magic", theme: "Harry Potter (Paris 1920 + Londres 1990)",
      blurb: "A melhor ride do Epic, por consenso",
      description: "Cenografia que alterna a Paris bruxa dos anos 1920 (Place Cachee) e a Londres dos anos 1990, ancorada pela atracao mais elogiada do parque.",
      pois: [
        { name: "Harry Potter and the Battle at the Ministry", kind: "ride", intensity: "thrill", note: "dark ride omnidirecional (ao fundo)", xy: { x: 50, y: 24 } },
        { name: "Le Cirque Arcanus", kind: "show", note: "teatro ao vivo com Newt Scamander", xy: { x: 76, y: 38 } },
        { name: "Place Cachee (Paris bruxa, 1920)", kind: "landmark", note: "praca bruxa parisiense (centro)", photoQ: "Place Cachee Ministry of Magic Epic Universe", xy: { x: 50, y: 50 } },
        { name: "Varinha interativa", kind: "experience", note: "funciona nas 3 areas Wizarding", xy: { x: 28, y: 44 } },
        { name: "Cafe L'air de la Sirene", kind: "dining", xy: { x: 30, y: 66 } },
        { name: "Le Gobelet Noir", kind: "dining", xy: { x: 72, y: 64 } },
      ],
      tip: "Battle at the Ministry e apontada como a melhor ride do Epic — pegue cedo ou via Express. A varinha funciona nas 3 areas Wizarding.",
      photoFile: "Skylineof Wizarding World Ministry of Magic at night.jpg",
      icon: "Wand2", accent: "#0f766e", accent2: "#0c2e2b", pos: { x: 80, y: 62 }, shape: "street",
    },
    {
      id: "epic-darkuniverse", name: "Dark Universe", theme: "Universal Classic Monsters",
      blurb: "Vila gotica de Darkmoor",
      description: "Terror gotico ambientado na vila de Darkmoor, dedicado aos monstros classicos da Universal (Frankenstein, lobisomem e cia.).",
      pois: [
        { name: "Monsters Unchained: The Frankenstein Experiment", kind: "ride", intensity: "thrill", note: "dentro do Frankenstein Manor (ao fundo da praca)", xy: { x: 50, y: 28 } },
        { name: "Curse of the Werewolf", kind: "ride", intensity: "thrill", note: "coaster giratorio multi-lancamento", xy: { x: 80, y: 44 } },
        { name: "Darkmoor Monster Makeup Experience", kind: "experience", note: "maquiagem de monstro", xy: { x: 22, y: 42 } },
        { name: "Vila de Darkmoor", kind: "landmark", note: "praca central da vila (o coracao de Darkmoor)", photoQ: "Dark Universe Darkmoor Epic Universe", xy: { x: 50, y: 54 } },
        { name: "Das Stakehaus", kind: "dining", note: "steakhouse elogiadissimo", xy: { x: 32, y: 70 } },
        { name: "Burning Blade Tavern", kind: "dining", xy: { x: 70, y: 70 } },
      ],
      tip: "Guarde para depois do por do sol — a atmosfera fica perfeita. Monsters Unchained e a headliner; Das Stakehaus e elogiadissimo.",
      photoFile: "Frankenstein Manor Night Epic Universe.jpg",
      icon: "Ghost", accent: "#166534", accent2: "#0a0a0a", pos: { x: 21, y: 30 }, shape: "loop",
    },
  ],
};

const PARKS: Park[] = [PARK_USF, PARK_IOA, PARK_EPIC];

const ALL_LANDS: { land: Land; park: Park }[] = PARKS.flatMap((p) =>
  p.lands.map((l) => ({ land: l, park: p }))
);

/* =================== CSS (animacoes, hover, scroll) ==================== */
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Sora:wght@300;400;500;600;700&display=swap');
.uo-root, .uo-root * { box-sizing: border-box; }
.uo-root { font-family: 'Sora', system-ui, -apple-system, sans-serif; -webkit-font-smoothing: antialiased; }
.uo-display { font-family: 'Bebas Neue', 'Sora', sans-serif; letter-spacing: .02em; }
@keyframes uo-fade-up { from { opacity:0; transform: translateY(16px);} to { opacity:1; transform:none;} }
@keyframes uo-pop { from { opacity:0; transform: translate(-50%,-50%) scale(.6);} to { opacity:1; transform: translate(-50%,-50%) scale(1);} }
@keyframes uo-drift { 0%,100% { transform: translate(0,0);} 50% { transform: translate(2%,-2%);} }
@keyframes uo-drawer { from { transform: translateX(110%);} to { transform:none;} }
@keyframes uo-overlay { from { opacity:0;} to { opacity:1;} }
@keyframes uo-zoom { from { opacity:0; transform: scale(.92);} to { opacity:1; transform:none;} }
.uo-fade { animation: uo-fade-up .55s cubic-bezier(.2,.7,.2,1) both; }
.uo-card { transition: transform .35s cubic-bezier(.2,.7,.2,1), box-shadow .35s ease; cursor:pointer; }
.uo-card:hover { transform: translateY(-8px); }
.uo-node { transition: transform .25s cubic-bezier(.2,.7,.2,1); cursor:pointer; }
.uo-node:hover { transform: translate(-50%,-50%) scale(1.13) !important; z-index: 40 !important; }
.uo-node:hover .uo-node-badge { filter: brightness(1.15); box-shadow: 0 0 0 3px rgba(255,255,255,.2), 0 12px 30px rgba(0,0,0,.55); }
.uo-listcard { transition: transform .25s ease, border-color .25s ease; cursor:pointer; }
.uo-listcard:hover { transform: translateY(-3px); }
.uo-attr { transition: transform .2s ease, border-color .2s ease, background .2s ease; cursor:pointer; text-decoration:none; }
.uo-attr:hover { transform: translateY(-3px); }
.uo-pin { transition: transform .2s ease; cursor:pointer; text-decoration:none; }
.uo-pin:hover { transform: translate(-50%,-50%) scale(1.18) !important; z-index:30 !important; }
/* tooltip de hover reutilizavel (aparece rapido com o nome) */
.uo-tip { position: relative; }
.uo-tip::after { content: attr(data-tip); position:absolute; bottom:calc(100% + 9px); left:50%; transform:translateX(-50%) translateY(3px); width:max-content; max-width:170px; text-align:center; white-space:normal; line-height:1.25; padding:5px 9px; border-radius:8px; background:rgba(6,9,15,.97); border:1px solid rgba(255,255,255,.16); color:#fff; font-size:11px; font-weight:600; box-shadow:0 8px 22px rgba(0,0,0,.6); opacity:0; visibility:hidden; pointer-events:none; transition:opacity .1s ease, transform .1s ease, visibility .1s; z-index:60; }
.uo-tip::before { content:""; position:absolute; bottom:calc(100% + 4px); left:50%; transform:translateX(-50%); border:5px solid transparent; border-top-color:rgba(6,9,15,.97); opacity:0; visibility:hidden; pointer-events:none; transition:opacity .1s ease, visibility .1s; z-index:60; }
.uo-tip:hover::after { opacity:1; visibility:visible; transform:translateX(-50%) translateY(0); }
.uo-tip:hover::before { opacity:1; visibility:visible; }
.uo-chip { transition: all .18s ease; cursor:pointer; border:none; }
.uo-chip:hover { filter: brightness(1.12); }
.uo-btn { transition: all .2s ease; cursor:pointer; border:none; }
.uo-btn:hover { filter: brightness(1.12); }
.uo-link { transition: all .2s ease; }
.uo-link:hover { filter: brightness(1.25); text-decoration: underline; }
.uo-scroll::-webkit-scrollbar { width: 9px; height: 9px; }
.uo-scroll::-webkit-scrollbar-thumb { background: rgba(255,255,255,.18); border-radius: 99px; }
.uo-scroll::-webkit-scrollbar-track { background: transparent; }
@media (max-width: 640px) {
  .uo-node-label { font-size: 9.5px !important; max-width: 72px !important; }
  .uo-node-badge { width: 42px !important; height: 42px !important; }
}
/* Leaflet (mapa satelite): tema escuro + marcadores sem o fundo branco padrao */
.leaflet-container { background: #0c1018; font-family: 'Sora', system-ui, sans-serif; outline: none; }
.leaflet-div-icon, .uo-leaflet-marker { background: transparent; border: none; }
.uo-leaflet-marker { cursor: pointer; }
.leaflet-bar a { background: rgba(8,11,18,.82); color: #fff; border-bottom-color: rgba(255,255,255,.12); }
.leaflet-bar a:hover { background: rgba(20,26,40,.92); }
.leaflet-control-attribution { background: rgba(8,11,18,.72) !important; color: rgba(255,255,255,.55) !important; font-size: 10px; }
.leaflet-control-attribution a { color: rgba(255,255,255,.8) !important; }
/* mapa ilustrado: cintilancia das luzes do parque */
@keyframes uo-twinkle { 0%,100% { opacity:.35; } 50% { opacity:.95; } }
.uo-twinkle { animation: uo-twinkle 3.2s ease-in-out infinite; }
`;

/* ===================== Componente: imagem/hero ======================== */
const Hero: React.FC<{
  file?: string; srcUrl?: string; name: string; accent: string; accent2: string;
  Icon: LucideIcon; height: number | string; rounded?: number;
  zoomable?: boolean; caption?: string;
}> = ({ file, srcUrl, name, accent, accent2, Icon, height, rounded, zoomable, caption }) => {
  const [failed, setFailed] = useState(false);
  const openLightbox = useLightbox();
  const thumbUrl = srcUrl ?? (file ? fileUrl(file, 1400) : null);
  const fullUrl = srcUrl ?? (file ? fileUrl(file, 1600) : null);
  const showPhoto = !!thumbUrl && !failed;
  const canZoom = showPhoto && !!zoomable;
  const iconSize = typeof height === "number" ? Math.min(height * 0.42, 112) : 96;
  const onZoom = (ev: React.MouseEvent) => {
    if (!canZoom || !fullUrl) return;
    ev.stopPropagation();
    openLightbox({ src: fullUrl, title: name, subtitle: caption, href: file ? filePage(file) : undefined, hrefLabel: file ? "Ver no Wikimedia Commons" : undefined });
  };
  return (
    <div onClick={canZoom ? onZoom : undefined} style={{
      position: "relative", width: "100%", height, overflow: "hidden", borderRadius: rounded ?? 0,
      cursor: canZoom ? "zoom-in" : "default",
      background: `linear-gradient(135deg, ${accent} 0%, ${accent2} 100%)`,
    }}>
      <div style={{ position: "absolute", inset: 0, opacity: showPhoto ? 0 : 1, transition: "opacity .4s ease" }}>
        <div style={{ position: "absolute", inset: "-20%", background: "radial-gradient(circle at 30% 30%, rgba(255,255,255,.22), transparent 55%)", animation: "uo-drift 9s ease-in-out infinite" }} />
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Icon size={iconSize} color="rgba(255,255,255,.92)" strokeWidth={1.3} />
        </div>
      </div>
      {showPhoto && (
        <img src={thumbUrl as string} alt={name} loading="lazy" referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
      )}
      <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(8,10,18,0) 35%, rgba(8,10,18,.82) 100%)" }} />
      {canZoom && (
        <span title="Ampliar imagem" style={{ position: "absolute", top: 12, left: 12, display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 600, color: "#fff", background: "rgba(8,11,18,.55)", border: "1px solid rgba(255,255,255,.22)", padding: "5px 9px", borderRadius: 99, backdropFilter: "blur(4px)", pointerEvents: "none" }}>
          <ZoomIn size={13} /> Ampliar
        </span>
      )}
    </div>
  );
};

/* ===================== Componente: card de parque ===================== */
const ParkCard: React.FC<{ park: Park; index: number; onOpen: () => void }> = ({ park, index, onOpen }) => {
  const Icon = iconOf(park.lands.find((l) => l.id === "epic-celestial")?.icon ?? park.lands[0].icon);
  return (
    <div className="uo-card uo-fade" onClick={onOpen} style={{
      animationDelay: `${0.08 * index}s`, borderRadius: 20, overflow: "hidden", position: "relative",
      background: "rgba(255,255,255,.03)", border: "1px solid rgba(255,255,255,.08)",
      boxShadow: `0 18px 50px -22px ${park.accent}aa`,
    }}>
      <div style={{ position: "relative" }}>
        <Hero file={park.heroFile} name={park.name} accent={park.accent} accent2={park.accent2} Icon={Icon} height={186} />
        <span style={{ position: "absolute", top: 12, right: 12, fontSize: 12, fontWeight: 700, padding: "5px 11px", borderRadius: 99, color: "#0b0e16", background: park.accent, boxShadow: "0 4px 14px rgba(0,0,0,.4)" }}>{park.ratingLabel}</span>
        <span style={{ position: "absolute", bottom: 12, left: 16, fontSize: 11, fontWeight: 600, color: "rgba(255,255,255,.88)", letterSpacing: ".09em", textTransform: "uppercase" }}>{park.lands.length} regioes</span>
      </div>
      <div style={{ padding: "16px 18px 20px" }}>
        <h3 className="uo-display" style={{ margin: 0, fontSize: 30, lineHeight: 1, color: "#fff" }}>{park.name}</h3>
        <p style={{ margin: "8px 0 12px", fontSize: 13.5, color: park.accent, fontWeight: 600 }}>{park.tagline}</p>
        <p style={{ margin: 0, fontSize: 13, color: "rgba(255,255,255,.6)", lineHeight: 1.5 }}>{park.profile}</p>
        <div style={{ marginTop: 16, display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, color: "#fff", padding: "9px 16px", borderRadius: 99, background: `linear-gradient(135deg, ${park.accent}, ${park.accent2})` }}>
          Explorar o mapa <MapIcon size={15} />
        </div>
      </div>
    </div>
  );
};

/* ===================== Componente: no do mapa ========================= */
const LandNode: React.FC<{ land: Land; index: number; fav: boolean; hub?: boolean; onClick: () => void }> = ({ land, index, fav, hub, onClick }) => {
  const Icon = iconOf(land.icon);
  return (
    <button className="uo-node" onClick={onClick} style={{
      position: "absolute", left: `${land.pos.x}%`, top: `${land.pos.y}%`, transform: "translate(-50%,-50%)",
      background: "transparent", padding: 0, border: "none", display: "flex", flexDirection: "column",
      alignItems: "center", gap: 6, width: 96, animation: "uo-pop .5s cubic-bezier(.2,.7,.2,1) both",
      animationDelay: `${0.05 * index + 0.15}s`, zIndex: hub ? 25 : 20,
    }}>
      <span className="uo-node-badge" style={{
        position: "relative", width: hub ? 66 : 46, height: hub ? 66 : 46, borderRadius: "50%",
        display: "flex", alignItems: "center", justifyContent: "center",
        background: `linear-gradient(135deg, ${land.accent}, ${land.accent2})`,
        boxShadow: `0 8px 22px ${land.accent}77, inset 0 0 0 1px rgba(255,255,255,.18)`,
      }}>
        <Icon size={hub ? 30 : 22} color="#fff" strokeWidth={1.8} />
        {fav && (
          <span style={{ position: "absolute", top: -5, right: -5, width: 18, height: 18, borderRadius: "50%", background: "#ef4444", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 2px 6px rgba(0,0,0,.45)" }}>
            <Heart size={10} color="#fff" fill="#fff" />
          </span>
        )}
      </span>
      <span className="uo-node-label" style={{ fontSize: 11, fontWeight: 600, color: "#fff", textAlign: "center", lineHeight: 1.15, maxWidth: 92, textShadow: "0 1px 4px rgba(0,0,0,.85)" }}>
        {land.name.replace("Wizarding World – ", "")}
      </span>
    </button>
  );
};

/* ===================== Mapa ILUSTRADO (clicavel) ====================== */
/* geometria: curvas suaves (Catmull-Rom) p/ lagoa e promenade organicas */
const towardCenter = (p: { x: number; y: number }, f: number) => ({ x: 50 + (p.x - 50) * f, y: 50 + (p.y - 50) * f });
const byAngle = (pts: { x: number; y: number }[]) =>
  [...pts].sort((a, b) => Math.atan2(a.y - 50, a.x - 50) - Math.atan2(b.y - 50, b.x - 50));
const smoothClosed = (pts: { x: number; y: number }[]): string => {
  const n = pts.length;
  if (n < 3) return "";
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const c1x = p1.x + (p2.x - p0.x) / 6, c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6, c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d + " Z";
};
const smoothOpen = (pts: { x: number; y: number }[]): string => {
  const n = pts.length;
  if (n < 2) return "";
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6, c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6, c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
};

/* vegetacao decorativa (dots verdes na faixa externa) — posicoes fixas/deterministicas */
const VEGETATION: { x: number; y: number; r: number }[] = [
  { x: 8, y: 12, r: 3.2 }, { x: 15, y: 6, r: 2.2 }, { x: 5, y: 30, r: 2.6 }, { x: 11, y: 22, r: 1.8 },
  { x: 92, y: 13, r: 3.0 }, { x: 85, y: 7, r: 2.0 }, { x: 95, y: 30, r: 2.6 }, { x: 89, y: 21, r: 1.9 },
  { x: 7, y: 70, r: 2.8 }, { x: 13, y: 90, r: 3.2 }, { x: 5, y: 82, r: 2.0 }, { x: 20, y: 95, r: 2.2 },
  { x: 93, y: 71, r: 2.8 }, { x: 87, y: 91, r: 3.0 }, { x: 96, y: 82, r: 2.0 }, { x: 80, y: 96, r: 2.2 },
  { x: 50, y: 4, r: 2.4 }, { x: 38, y: 6, r: 1.7 }, { x: 62, y: 6, r: 1.7 }, { x: 3, y: 52, r: 2.0 }, { x: 97, y: 50, r: 2.0 },
];

const IllustratedMap: React.FC<{ park: Park; isFav: (id: string) => boolean; onSelect: (l: Land) => void }> = ({ park, isFav, onSelect }) => {
  const hub = park.layout === "hub";
  const center = park.lands.find((l) => l.pos.x === 50 && l.pos.y === 50);
  const worlds = park.lands.filter((l) => l !== center);
  const ring = byAngle(park.lands.map((l) => ({ x: l.pos.x, y: l.pos.y })));
  const promenade = smoothClosed(ring.map((p) => towardCenter(p, 0.74)));
  const lagoon = smoothClosed(ring.map((p) => towardCenter(p, 0.42)));
  const lights = ring.map((p) => towardCenter(p, 0.6)); // luzes quentes na orla/caminhos
  return (
    <div style={{ position: "relative", width: "100%", maxWidth: 760, margin: "0 auto" }}>
      <div style={{
        position: "relative", width: "100%", aspectRatio: "7 / 5", borderRadius: 24, overflow: "hidden",
        border: "1px solid rgba(255,255,255,.08)",
        background: `radial-gradient(circle at 50% 42%, ${park.accent}1c, transparent 58%), radial-gradient(ellipse at 18% 82%, rgba(40,120,78,.16), transparent 52%), radial-gradient(ellipse at 84% 80%, rgba(40,120,78,.13), transparent 52%), radial-gradient(ellipse at 78% 16%, rgba(40,120,78,.12), transparent 50%), #0b1016`,
      }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", zIndex: 2 }}>
          <defs>
            <radialGradient id={`uo-water-${park.id}`} cx="42%" cy="32%" r="80%">
              <stop offset="0%" stopColor="#3a86c4" />
              <stop offset="55%" stopColor="#1a4e76" />
              <stop offset="100%" stopColor="#08233b" />
            </radialGradient>
            <radialGradient id={`uo-veg-${park.id}`} cx="40%" cy="35%" r="75%">
              <stop offset="0%" stopColor="#2f7d4f" />
              <stop offset="100%" stopColor="#163320" />
            </radialGradient>
            <filter id={`uo-soft-${park.id}`} x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="1.5" />
            </filter>
            <filter id={`uo-glow-${park.id}`} x="-70%" y="-70%" width="240%" height="240%">
              <feGaussianBlur stdDeviation="4.2" />
            </filter>
          </defs>

          {/* vegetacao decorativa (faixa externa) */}
          {VEGETATION.map((v, i) => (
            <circle key={"veg" + i} cx={v.x} cy={v.y} r={v.r} fill={`url(#uo-veg-${park.id})`} opacity="0.55" filter={`url(#uo-soft-${park.id})`} />
          ))}

          {/* halo luminoso por tras de cada area (zona "acesa") */}
          {worlds.map((l) => (
            <ellipse key={l.id + "-halo"} cx={l.pos.x} cy={l.pos.y} rx="15" ry="14" fill={l.accent} opacity="0.16" filter={`url(#uo-glow-${park.id})`} />
          ))}

          {/* plots organicos das lands (footprint) */}
          {worlds.map((l) => (
            <ellipse key={l.id + "-plot"} cx={l.pos.x} cy={l.pos.y} rx="11.5" ry="11" fill={l.accent} opacity="0.34" filter={`url(#uo-soft-${park.id})`} />
          ))}

          {hub ? (
            <>
              {/* spokes (portais a partir do Celestial) */}
              {worlds.map((l) => (
                <path key={l.id + "-spoke"} d={`M 50 50 L ${l.pos.x} ${l.pos.y}`} stroke="rgba(228,216,184,.26)" strokeWidth="3" strokeLinecap="round" />
              ))}
              {/* hub central verde (Celestial Park) */}
              <ellipse cx="50" cy="50" rx="23" ry="21" fill="rgba(72,112,82,.20)" filter={`url(#uo-soft-${park.id})`} />
              {/* corredor da entrada ate o Helios (norte) */}
              <path d="M 50 92 L 50 9" stroke="rgba(228,216,184,.18)" strokeWidth="2.4" strokeLinecap="round" />
              {/* fontes/agua do Celestial */}
              <ellipse cx="50" cy="49" rx="8.5" ry="8" fill={`url(#uo-water-${park.id})`} stroke="rgba(130,190,225,.4)" strokeWidth="0.5" />
            </>
          ) : (
            <>
              {/* promenade (loop ao redor da lagoa) */}
              <path d={promenade} fill="none" stroke="rgba(228,216,184,.30)" strokeWidth="3.6" strokeLinejoin="round" />
              <path d={promenade} fill="none" stroke="rgba(255,248,228,.5)" strokeWidth="0.45" strokeDasharray="1.6 1.8" strokeLinejoin="round" />
              {/* lagoa irregular */}
              <path d={lagoon} fill={`url(#uo-water-${park.id})`} stroke="rgba(130,190,225,.38)" strokeWidth="0.6" strokeLinejoin="round" />
              {/* brilho da agua (reflexo) */}
              <ellipse cx="42" cy="38" rx="9" ry="5" fill="rgba(255,255,255,.10)" filter={`url(#uo-soft-${park.id})`} />
            </>
          )}

          {/* luzes quentes do parque (orla / caminhos) com leve cintilancia */}
          {lights.map((p, i) => (
            <circle key={"light" + i} className="uo-twinkle" cx={p.x} cy={p.y} r="0.85" fill="#ffe7a8"
              style={{ animationDelay: `${(i % 5) * 0.7}s` }} />
          ))}
        </svg>

        {/* vinheta de profundidade (sobre o SVG, atras dos marcadores) */}
        <div style={{ position: "absolute", inset: 0, zIndex: 3, pointerEvents: "none", background: "radial-gradient(ellipse at 50% 42%, transparent 50%, rgba(4,7,12,.5) 100%)" }} />

        {/* rotulos centrais */}
        {!hub && (
          <span style={{ position: "absolute", left: "50%", top: "49%", transform: "translate(-50%,-50%)", zIndex: 3, fontSize: 10, color: "rgba(255,255,255,.45)", fontWeight: 600, letterSpacing: ".18em", pointerEvents: "none" }}>LAGOA</span>
        )}
        {hub && (
          <div style={{ position: "absolute", left: "50%", top: "8%", transform: "translate(-50%,-50%)", zIndex: 4, display: "flex", flexDirection: "column", alignItems: "center", gap: 3, pointerEvents: "none" }}>
            <span style={{ width: 16, height: 16, borderRadius: "50% 50% 50% 50% / 70% 70% 30% 30%", background: "linear-gradient(180deg,#c9b27a,#7c6a3e)", boxShadow: "0 2px 6px rgba(0,0,0,.5)" }} />
            <span style={{ fontSize: 8.5, fontWeight: 700, letterSpacing: ".12em", color: "rgba(255,255,255,.5)", whiteSpace: "nowrap" }}>HELIOS GRAND</span>
          </div>
        )}

        {/* bussola */}
        <div style={{ position: "absolute", top: 12, right: 12, zIndex: 6, width: 38, height: 38, borderRadius: "50%", background: "rgba(8,11,18,.55)", border: "1px solid rgba(255,255,255,.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Compass size={20} color="rgba(255,255,255,.7)" />
        </div>
        {/* entrada */}
        <div style={{ position: "absolute", left: "50%", top: "95.5%", transform: "translate(-50%,-50%)", zIndex: 6, fontSize: 9.5, fontWeight: 700, letterSpacing: ".12em", color: "rgba(255,255,255,.6)", background: "rgba(8,11,18,.5)", padding: "3px 9px", borderRadius: 99, whiteSpace: "nowrap" }}>▲ ENTRADA</div>

        {park.lands.map((l, i) => (
          <LandNode key={l.id} land={l} index={i} fav={isFav(l.id)} hub={hub && l === center} onClick={() => onSelect(l)} />
        ))}
      </div>
      <p style={{ textAlign: "center", marginTop: 12, fontSize: 12.5, color: "rgba(255,255,255,.45)" }}>
        Layout fiel a geografia real (arte original). Toque em uma regiao para abrir o mini-mapa, os POIs e as dicas.
      </p>
    </div>
  );
};

/* ===================== Mapa REAL: satelite interativo ================= */
/* Leaflet + Esri World Imagery (foto aerea gratuita). Cada land e um marcador
   na coordenada real (landLatLon), com badge de fila ao vivo quando houver.
   Toggle satelite/ruas. Atribuicao Esri obrigatoria (esta no controle do mapa). */
const ESRI_SAT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ESRI_REF = "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";
const OSM_STD = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ESRI_ATTR = 'Imagery &copy; <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics';
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

/* cor do tempo de fila: verde curto, ambar medio, vermelho longo */
const waitColor = (w: WaitInfo | null): string =>
  !w || !w.open ? "#64748b" : w.wait <= 25 ? "#22c55e" : w.wait <= 55 ? "#f59e0b" : "#ef4444";

/* HTML do marcador (divIcon): bolha com gradiente + chip com nome e fila */
const landMarkerHtml = (land: Land, fav: boolean, wait: WaitInfo | null): string => {
  const name = land.name.replace("Wizarding World – ", "");
  const heart = fav ? `<span style="color:#ef4444;font-size:11px;line-height:1;">&#9829;</span>` : "";
  const waitChip = wait
    ? `<span style="display:inline-flex;align-items:center;gap:3px;color:${waitColor(wait)};font-weight:700;">&#9201; ${wait.open ? wait.wait + "'" : "fechado"}</span>`
    : "";
  return (
    `<div style="display:flex;flex-direction:column;align-items:center;">` +
      `<div style="width:28px;height:28px;border-radius:50%;background:linear-gradient(135deg,${land.accent},${land.accent2});box-shadow:0 4px 12px rgba(0,0,0,.65),inset 0 0 0 2px rgba(255,255,255,.9);"></div>` +
      `<div style="margin-top:4px;display:flex;align-items:center;gap:5px;white-space:nowrap;background:rgba(8,11,18,.85);border:1px solid rgba(255,255,255,.18);padding:3px 8px;border-radius:99px;font-family:Sora,system-ui,sans-serif;font-size:11px;font-weight:600;color:#fff;box-shadow:0 3px 10px rgba(0,0,0,.55);">` +
        `${name}${heart}${waitChip}` +
      `</div>` +
    `</div>`
  );
};

const SatelliteMap: React.FC<{
  park: Park; favs: string[]; onSelect: (l: Land) => void; waits: WaitMap | null;
}> = ({ park, favs, onSelect, waits }) => {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const baseRef = useRef<L.TileLayer | null>(null);
  const refRef = useRef<L.TileLayer | null>(null);
  const [layer, setLayer] = useState<"sat" | "ruas">("sat");

  // mantem callbacks/dados frescos sem recriar o mapa
  const onSelectRef = useRef(onSelect); onSelectRef.current = onSelect;

  // init do mapa (uma vez por parque)
  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const map = L.map(elRef.current, {
      center: [park.lat, park.lon], zoom: 17, minZoom: 15, maxZoom: 19, scrollWheelZoom: false,
    });
    baseRef.current = L.tileLayer(ESRI_SAT, { maxZoom: 19, attribution: ESRI_ATTR }).addTo(map);
    refRef.current = L.tileLayer(ESRI_REF, { maxZoom: 19, opacity: 0.85 }).addTo(map); // rotulos de ruas/lugares
    markersRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; markersRef.current = baseRef.current = refRef.current = null; };
  }, [park.id, park.lat, park.lon]);

  // troca satelite <-> ruas
  useEffect(() => {
    const base = baseRef.current, ref = refRef.current, map = mapRef.current;
    if (!base || !map) return;
    if (layer === "sat") {
      base.setUrl(ESRI_SAT); base.options.attribution = ESRI_ATTR;
      if (ref) ref.addTo(map);
    } else {
      base.setUrl(OSM_STD); base.options.attribution = OSM_ATTR;
      if (ref) map.removeLayer(ref);
    }
    map.attributionControl.removeAttribution(ESRI_ATTR);
    map.attributionControl.removeAttribution(OSM_ATTR);
    map.attributionControl.addAttribution(layer === "sat" ? ESRI_ATTR : OSM_ATTR);
  }, [layer]);

  // (re)desenha marcadores quando muda parque, favoritos ou filas
  useEffect(() => {
    const group = markersRef.current; if (!group) return;
    group.clearLayers();
    park.lands.forEach((land) => {
      const [lat, lon] = landLatLon(park, land);
      const head = land.pois.find((p) => p.kind === "ride" && p.intensity === "thrill")
        ?? land.pois.find((p) => p.kind === "ride");
      const wait = head ? waitFor(head.queue ?? head.name, waits) : null;
      const icon = L.divIcon({
        html: landMarkerHtml(land, favs.includes(land.id), wait),
        className: "uo-leaflet-marker", iconSize: [140, 52], iconAnchor: [70, 14],
      });
      L.marker([lat, lon], { icon }).on("click", () => onSelectRef.current(land)).addTo(group);
    });
  }, [park.id, waits, favs]);

  return (
    <div style={{ width: "100%", maxWidth: 760, margin: "0 auto" }}>
      <div style={{ position: "relative", width: "100%", aspectRatio: "7 / 5", borderRadius: 24, overflow: "hidden", border: "1px solid rgba(255,255,255,.08)", background: "#0c1018" }}>
        <div ref={elRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
        <span style={{ position: "absolute", top: 12, left: 12, zIndex: 500, fontSize: 11, fontWeight: 600, color: "#fff", background: "rgba(8,11,18,.7)", padding: "5px 11px", borderRadius: 99, backdropFilter: "blur(4px)", pointerEvents: "none" }}>
          🛰️ {layer === "sat" ? "Satélite real · Esri" : "Ruas · OpenStreetMap"}
        </span>
        <button className="uo-btn" onClick={() => setLayer((m) => (m === "sat" ? "ruas" : "sat"))}
          style={{ position: "absolute", top: 12, right: 12, zIndex: 500, display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, fontWeight: 600, color: "#fff", background: "rgba(8,11,18,.7)", border: "1px solid rgba(255,255,255,.22)", padding: "6px 11px", borderRadius: 99, backdropFilter: "blur(4px)" }}>
          <Layers size={13} /> {layer === "sat" ? "Ver ruas" : "Ver satélite"}
        </button>
      </div>
      <p style={{ textAlign: "center", margin: "14px 0 10px", fontSize: 12.5, color: "rgba(255,255,255,.45)" }}>
        Foto aérea real. Toque num marcador (ou num atalho abaixo) para abrir a região:
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
        {park.lands.map((l) => {
          const Icon = iconOf(l.icon);
          return (
            <button key={l.id} className="uo-btn" onClick={() => onSelect(l)} style={{ display: "inline-flex", alignItems: "center", gap: 7, padding: "7px 13px", borderRadius: 99, background: "rgba(255,255,255,.05)", border: `1px solid ${l.accent}55`, color: "#fff", fontSize: 12.5, fontWeight: 600 }}>
              <span style={{ width: 20, height: 20, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: `linear-gradient(135deg, ${l.accent}, ${l.accent2})` }}>
                <Icon size={12} color="#fff" strokeWidth={2} />
              </span>
              {l.name.replace("Wizarding World – ", "")}
              {favs.includes(l.id) && <Heart size={11} color="#ef4444" fill="#ef4444" />}
            </button>
          );
        })}
      </div>
    </div>
  );
};

/* ===================== Mapa em LISTA ================================== */
const ParkListView: React.FC<{ park: Park; isFav: (id: string) => boolean; onSelect: (l: Land) => void }> = ({ park, isFav, onSelect }) => (
  <div style={{ display: "grid", gap: 12, maxWidth: 760, margin: "0 auto", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))" }}>
    {park.lands.map((l, i) => {
      const Icon = iconOf(l.icon);
      return (
        <div key={l.id} className="uo-listcard uo-fade" onClick={() => onSelect(l)} style={{ animationDelay: `${0.04 * i}s`, display: "flex", gap: 12, alignItems: "center", padding: 12, borderRadius: 14, background: "rgba(255,255,255,.03)", border: "1px solid rgba(255,255,255,.08)" }}>
          <span style={{ flexShrink: 0, width: 46, height: 46, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", background: `linear-gradient(135deg, ${l.accent}, ${l.accent2})` }}>
            <Icon size={22} color="#fff" strokeWidth={1.8} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: "#fff" }}>{l.name.replace("Wizarding World – ", "")}</span>
              {isFav(l.id) && <Heart size={12} color="#ef4444" fill="#ef4444" />}
            </div>
            <div style={{ fontSize: 12, color: "rgba(255,255,255,.5)", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.blurb}</div>
          </div>
        </div>
      );
    })}
  </div>
);

/* ===================== Helper: titulo de secao ======================== */
const SectionTitle: React.FC<{ icon: React.ReactNode; color: string; children: React.ReactNode }> = ({ icon, color, children }) => (
  <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 10 }}>
    <span style={{ color }}>{icon}</span>
    <span style={{ fontSize: 12, fontWeight: 700, color: "#fff", letterSpacing: ".08em", textTransform: "uppercase" }}>{children}</span>
  </div>
);

const shortName = (s: string) => s.split(":")[0].split(" – ")[0].split(" (")[0].slice(0, 24);

const chipStyle = (active: boolean, color: string): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 600,
  padding: "7px 12px", borderRadius: 99,
  background: active ? color : "rgba(255,255,255,.05)",
  color: active ? "#0b0e16" : "rgba(255,255,255,.7)",
  border: active ? "1px solid transparent" : "1px solid rgba(255,255,255,.12)",
});

/* ===================== Mini-mapa da land (pins POI) =================== */
const LandMiniMap: React.FC<{ land: Land }> = ({ land }) => {
  const pins = land.pois.slice(0, 8);
  const manual = pins.length > 0 && pins.every((p) => !!p.xy);
  const pts: { x: number; y: number }[] = manual ? pins.map((p) => p.xy as { x: number; y: number }) : pinPositions(pins.length);
  const shape = land.shape ?? "loop";
  const showLabels = land.pois.length <= 4;
  const isEpic = land.id.startsWith("epic-");

  const cx = pts.reduce((s, p) => s + p.x, 0) / (pts.length || 1);
  const cy = pts.reduce((s, p) => s + p.y, 0) / (pts.length || 1);

  // tracado: street = trilha aberta do portal ao fundo; loop = circuito perimetral
  let routeD = "";
  let lineSeg: { a: { x: number; y: number }; b: { x: number; y: number } } | null = null;
  let connectorTo: { x: number; y: number } | null = null;
  if (shape === "street") {
    const ordered = [...pts].sort((a, b) => b.y - a.y); // entrada (baixo) -> fundo (topo)
    routeD = smoothOpen([{ x: 50, y: 92 }, ...ordered]);
  } else {
    const perim = manual ? pts.filter((p) => Math.hypot(p.x - cx, p.y - cy) > 13) : [...pts];
    const ordered = manual
      ? [...perim].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx))
      : perim;
    if (ordered.length >= 3) routeD = smoothClosed(ordered);
    else if (ordered.length === 2) lineSeg = { a: ordered[0], b: ordered[1] };
    if (ordered.length) connectorTo = ordered.reduce((m, p) => (p.y > m.y ? p : m), ordered[0]);
  }
  const showPlaza = shape === "loop" && pins.length >= 2;
  const plazaX = manual ? cx : 50;
  const plazaY = manual ? cy : 47;

  return (
    <div style={{ position: "relative", width: "100%", aspectRatio: "16 / 9" }}>
      {/* camada visual: mantem o clip / cantos arredondados */}
      <div style={{
        position: "absolute", inset: 0, borderRadius: 16, overflow: "hidden",
        border: "1px solid rgba(255,255,255,.1)",
        background: `radial-gradient(circle at 50% 40%, ${land.accent}33, transparent 60%), radial-gradient(ellipse at 14% 86%, rgba(40,120,78,.18), transparent 55%), radial-gradient(ellipse at 86% 84%, rgba(40,120,78,.14), transparent 55%), linear-gradient(135deg, ${land.accent2}, #0c1018)`,
      }}>
        <div style={{ position: "absolute", inset: "-15%", background: "radial-gradient(circle at 25% 22%, rgba(255,255,255,.10), transparent 55%)" }} />

        <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
          {/* praca central (hub) — so em lands de circuito (loop) */}
          {showPlaza && (
            <>
              <ellipse cx={plazaX} cy={plazaY} rx="6.5" ry="12" fill={land.accent} opacity="0.2" />
              <ellipse cx={plazaX} cy={plazaY} rx="4" ry="7.5" fill="none" stroke="rgba(255,255,255,.2)" strokeWidth="0.5" strokeDasharray="1.4 1.7" />
            </>
          )}
          {/* conector do portal/entrada ate o circuito (loop) */}
          {connectorTo && (
            <path d={`M 50 92 L ${connectorTo.x.toFixed(1)} ${connectorTo.y.toFixed(1)}`} stroke="rgba(228,216,184,.22)" strokeWidth="2.2" strokeLinecap="round" />
          )}
          {/* calcada / trajeto (loop fechado OU street aberta) */}
          {routeD && (
            <>
              <path d={routeD} fill="none" stroke="rgba(228,216,184,.28)" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" />
              <path d={routeD} fill="none" stroke="rgba(255,248,228,.42)" strokeWidth="0.4" strokeDasharray="1.4 1.7" strokeLinejoin="round" strokeLinecap="round" />
            </>
          )}
          {lineSeg && (
            <line x1={lineSeg.a.x} y1={lineSeg.a.y} x2={lineSeg.b.x} y2={lineSeg.b.y} stroke="rgba(228,216,184,.28)" strokeWidth="2.6" strokeLinecap="round" />
          )}
        </svg>

        <span style={{ position: "absolute", top: 10, left: 10, fontSize: 10, fontWeight: 700, letterSpacing: ".1em", color: "rgba(255,255,255,.78)", background: "rgba(8,11,18,.5)", padding: "4px 9px", borderRadius: 99 }}>
          MINI-MAPA · {land.pois.length} {land.pois.length === 1 ? "ponto" : "pontos"}
        </span>
        {/* bussola */}
        <div style={{ position: "absolute", top: 9, right: 9, width: 26, height: 26, borderRadius: "50%", background: "rgba(8,11,18,.5)", border: "1px solid rgba(255,255,255,.14)", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Compass size={14} color="rgba(255,255,255,.65)" />
        </div>
        {/* portal / entrada */}
        <div style={{ position: "absolute", left: "50%", bottom: 6, transform: "translateX(-50%)", fontSize: 8.5, fontWeight: 700, letterSpacing: ".11em", color: "rgba(255,255,255,.62)", background: "rgba(8,11,18,.55)", padding: "3px 8px", borderRadius: 99, whiteSpace: "nowrap" }}>
          ▲ {isEpic ? "PORTAL" : "ENTRADA"}
        </div>
      </div>

      {/* pins: camada livre por cima — o tooltip pode transbordar sem ser cortado */}
      {pins.map((p, i) => {
        const pos = pts[i]; const k = POI_KINDS[p.kind];
        return (
          <a key={p.name} className="uo-pin uo-tip" data-tip={p.name} aria-label={`${k.label}: ${p.name}`}
            href={imagesSearch(p.photoQ ?? p.name)} target="_blank" rel="noopener noreferrer"
            style={{ position: "absolute", left: `${pos.x}%`, top: `${pos.y}%`, transform: "translate(-50%,-50%)", display: "flex", flexDirection: "column", alignItems: "center", gap: 4, width: 90, zIndex: 10 }}>
            <span style={{ width: 34, height: 34, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, background: "rgba(8,11,18,.72)", border: `2px solid ${k.color}`, boxShadow: "0 4px 14px rgba(0,0,0,.5)" }}>{k.emoji}</span>
            {showLabels && <span style={{ fontSize: 9.5, fontWeight: 600, color: "#fff", textAlign: "center", lineHeight: 1.12, maxWidth: 88, textShadow: "0 1px 4px rgba(0,0,0,.9)" }}>{shortName(p.name)}</span>}
          </a>
        );
      })}
    </div>
  );
};

/* =============== Miniatura real do POI (Commons/Wikipedia) ============= */
const PoiThumb: React.FC<{ poi: Poi; size?: number }> = ({ poi, size = 64 }) => {
  const k = POI_KINDS[poi.kind];
  const openLightbox = useLightbox();
  const directThumb = poi.img ? fileUrl(poi.img, 480) : null;
  const directFull = poi.img ? fileUrl(poi.img, 1400) : null;
  const title = wikiOf(poi);
  const [wiki, setWiki] = useState<WikiImg | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (directThumb || !title) return;
    let alive = true;
    fetchWikiImg(title).then((r) => { if (alive) setWiki(r); });
    return () => { alive = false; };
  }, [title, directThumb]);
  const thumb = directThumb ?? wiki?.thumb ?? null;
  const full = directFull ?? wiki?.full ?? null;
  const show = !!thumb && !failed;
  const zoom = (ev: React.MouseEvent) => {
    if (!show || !full) return;
    ev.preventDefault(); ev.stopPropagation();
    openLightbox({ src: full, title: poi.name, subtitle: poi.note, href: imagesSearch(poi.photoQ ?? poi.name), hrefLabel: "Mais fotos na web" });
  };
  return (
    <div onClick={zoom} title={show ? "Ampliar" : undefined} style={{
      width: size, height: size, borderRadius: 10, overflow: "hidden", flexShrink: 0, position: "relative",
      background: `linear-gradient(135deg, ${k.color}33, rgba(8,11,18,.55))`, border: "1px solid rgba(255,255,255,.08)",
      display: "flex", alignItems: "center", justifyContent: "center", cursor: show ? "zoom-in" : "default",
    }}>
      {show ? (
        <img src={thumb as string} alt={poi.name} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)}
          style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      ) : (
        <span style={{ fontSize: Math.round(size * 0.4), lineHeight: 1 }}>{k.emoji}</span>
      )}
    </div>
  );
};

/* ===================== Card de POI (foto real + fila) ================= */
const PoiCard: React.FC<{ poi: Poi; accent: string; wait?: WaitInfo | null }> = ({ poi, accent, wait }) => {
  const k = POI_KINDS[poi.kind];
  const KIcon = k.Icon;
  const it = poi.intensity ? INTENSITY[poi.intensity] : null;
  return (
    <a className="uo-attr" href={imagesSearch(poi.photoQ ?? poi.name)} target="_blank" rel="noopener noreferrer"
      style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "11px 12px", borderRadius: 12, background: "rgba(255,255,255,.03)", border: "1px solid rgba(255,255,255,.08)" }}>
      <PoiThumb poi={poi} size={64} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: "#fff", display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
          <span>{poi.name}</span>
          {it && <span style={{ fontSize: 10, fontWeight: 700, color: it.color, border: `1px solid ${it.color}66`, borderRadius: 99, padding: "1px 7px" }}>{it.label}</span>}
          {poi.kind === "ride" && wait && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 10, fontWeight: 700, color: waitColor(wait), border: `1px solid ${waitColor(wait)}66`, borderRadius: 99, padding: "1px 7px" }}>
              <Clock size={10} /> {wait.open ? `${wait.wait} min` : "fechado"}
            </span>
          )}
        </div>
        {poi.note && <div style={{ fontSize: 12, color: "rgba(255,255,255,.5)", marginTop: 2 }}>{poi.note}</div>}
        <div style={{ marginTop: 7, display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, fontWeight: 600, color: accent }}>
          <Camera size={13} /> Ver fotos na web <ExternalLink size={11} />
        </div>
      </div>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, fontWeight: 700, color: k.color, border: `1px solid ${k.color}66`, borderRadius: 99, padding: "3px 8px", whiteSpace: "nowrap", flexShrink: 0 }}>
        <KIcon size={11} /> {k.label}
      </span>
    </a>
  );
};

/* ===================== Painel de detalhe da land ====================== */
const LandDetail: React.FC<{ land: Land; park: Park; fav: boolean; waits: WaitMap | null; onToggleFav: () => void; onClose: () => void }> = ({ land, park, fav, waits, onToggleFav, onClose }) => {
  const Icon = iconOf(land.icon);
  const [filter, setFilter] = useState<PoiKind | "all">("all");
  const kindsPresent = KIND_ORDER.filter((k) => land.pois.some((p) => p.kind === k));
  const shown = filter === "all" ? land.pois : land.pois.filter((p) => p.kind === filter);

  // hero: usa photoFile (Commons); se faltar, tenta a imagem do artigo (Wikipedia)
  const [heroWiki, setHeroWiki] = useState<WikiImg | null>(null);
  useEffect(() => {
    setHeroWiki(null);
    if (land.photoFile) return;
    const title = LAND_WIKI[land.id]; if (!title) return;
    let alive = true;
    fetchWikiImg(title).then((r) => { if (alive) setHeroWiki(r); });
    return () => { alive = false; };
  }, [land.id, land.photoFile]);

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 100, display: "flex", alignItems: "flex-end", justifyContent: "center", background: "rgba(4,6,12,.72)", backdropFilter: "blur(6px)", animation: "uo-overlay .25s ease both" }}>
      <div onClick={(ev) => ev.stopPropagation()} className="uo-scroll" style={{ width: "100%", maxWidth: 580, maxHeight: "93vh", overflowY: "auto", background: "#0e1320", border: "1px solid rgba(255,255,255,.1)", borderRadius: "24px 24px 0 0", animation: "uo-fade-up .35s cubic-bezier(.2,.7,.2,1) both" }}>
        <div style={{ position: "relative" }}>
          <Hero file={land.photoFile} srcUrl={land.photoFile ? undefined : heroWiki?.full} name={land.name.replace("Wizarding World – ", "")} accent={land.accent} accent2={land.accent2} Icon={Icon} height={210} zoomable caption={park.name} />
          <button className="uo-btn" onClick={onClose} style={{ position: "absolute", top: 14, right: 14, width: 38, height: 38, borderRadius: "50%", background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <X size={20} color="#fff" />
          </button>
          <div style={{ position: "absolute", left: 20, bottom: 16, right: 20 }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: park.accent, letterSpacing: ".1em", textTransform: "uppercase" }}>{park.shortName}</span>
            <h2 className="uo-display" style={{ margin: "4px 0 0", fontSize: 33, lineHeight: 1, color: "#fff" }}>{land.name.replace("Wizarding World – ", "Wizarding World — ")}</h2>
            <p style={{ margin: "6px 0 0", fontSize: 13, color: "rgba(255,255,255,.75)" }}>{land.theme}</p>
          </div>
        </div>

        <div style={{ padding: "18px 20px 28px" }}>
          <button className="uo-btn" onClick={onToggleFav} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "11px", borderRadius: 12, marginBottom: 16, fontSize: 14, fontWeight: 600, color: fav ? "#fff" : park.accent, background: fav ? "linear-gradient(135deg,#ef4444,#b91c1c)" : "rgba(255,255,255,.05)", boxShadow: fav ? "0 8px 22px rgba(239,68,68,.35)" : "none", border: fav ? "1px solid transparent" : `1px solid ${park.accent}55` }}>
            <Heart size={16} fill={fav ? "#fff" : "none"} color={fav ? "#fff" : park.accent} />
            {fav ? "Na Nossa Lista" : "Adicionar a Nossa Lista"}
          </button>

          <p style={{ fontSize: 14, lineHeight: 1.6, color: "rgba(255,255,255,.78)", margin: "0 0 20px" }}>{land.description}</p>

          <SectionTitle icon={<MapIcon size={15} />} color={park.accent}>Mini-mapa da regiao</SectionTitle>
          <LandMiniMap land={land} />
          <p style={{ fontSize: 12, color: "rgba(255,255,255,.45)", margin: "8px 0 20px", textAlign: "center" }}>
            {land.pois.length > 8
              ? `Mostrando 8 de ${land.pois.length} pontos no mini-mapa — todos estao nos cards abaixo.`
              : "Toque em um ponto do mapa (ou nos cards abaixo) para ver fotos na web."}
          </p>

          <SectionTitle icon={<Camera size={15} />} color={park.accent}>Pontos de interesse · {land.pois.length}</SectionTitle>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginBottom: 14 }}>
            <button className="uo-chip" onClick={() => setFilter("all")} style={chipStyle(filter === "all", park.accent)}>Tudo · {land.pois.length}</button>
            {kindsPresent.map((k) => {
              const meta = POI_KINDS[k]; const MIcon = meta.Icon;
              const count = land.pois.filter((p) => p.kind === k).length;
              return (
                <button key={k} className="uo-chip" onClick={() => setFilter(k)} style={chipStyle(filter === k, meta.color)}>
                  <MIcon size={12} /> {meta.label} · {count}
                </button>
              );
            })}
          </div>
          <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", marginBottom: 20 }}>
            {shown.map((p) => <PoiCard key={p.name} poi={p} accent={park.accent} wait={p.kind === "ride" ? waitFor(p.queue ?? p.name, waits) : null} />)}
          </div>

          <div style={{ display: "flex", gap: 10, padding: "13px 14px", borderRadius: 12, background: `${park.accent}14`, border: `1px solid ${park.accent}33`, marginBottom: 20 }}>
            <Lightbulb size={18} color={park.accent} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: park.accent, letterSpacing: ".06em", textTransform: "uppercase", marginBottom: 3 }}>Dica de ouro</div>
              <div style={{ fontSize: 13, color: "rgba(255,255,255,.82)", lineHeight: 1.5 }}>{land.tip}</div>
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
            {land.photoFile && (
              <a className="uo-link" href={filePage(land.photoFile)} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: park.accent, textDecoration: "none", fontWeight: 600 }}>
                <ExternalLink size={14} /> Foto da regiao (Wikimedia Commons)
              </a>
            )}
            <a className="uo-link" href={imagesSearch(land.name.replace("Wizarding World – ", ""))} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "rgba(255,255,255,.65)", textDecoration: "none", fontWeight: 600 }}>
              <ExternalLink size={14} /> Mais fotos da regiao
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ===================== Drawer: Nossa Lista ============================ */
const FavoritesDrawer: React.FC<{ favIds: string[]; onClose: () => void; onRemove: (id: string) => void; onOpenLand: (parkId: string, landId: string) => void; onItinerary: () => void }> = ({ favIds, onClose, onRemove, onOpenLand, onItinerary }) => {
  const items = favIds.map((id) => ALL_LANDS.find((x) => x.land.id === id)).filter(Boolean) as { land: Land; park: Park }[];
  const byPark = PARKS.map((p) => ({ park: p, lands: items.filter((it) => it.park.id === p.id).map((it) => it.land) })).filter((g) => g.lands.length > 0);
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 110, background: "rgba(4,6,12,.6)", display: "flex", justifyContent: "flex-end", animation: "uo-overlay .25s ease both" }}>
      <div onClick={(ev) => ev.stopPropagation()} className="uo-scroll" style={{ width: "100%", maxWidth: 400, height: "100%", overflowY: "auto", background: "#0e1320", borderLeft: "1px solid rgba(255,255,255,.1)", animation: "uo-drawer .35s cubic-bezier(.2,.7,.2,1) both", padding: "22px 20px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
          <h2 className="uo-display" style={{ margin: 0, fontSize: 30, color: "#fff", display: "flex", alignItems: "center", gap: 8 }}>
            <Heart size={22} color="#ef4444" fill="#ef4444" /> Nossa Lista
          </h2>
          <button className="uo-btn" onClick={onClose} style={{ width: 36, height: 36, borderRadius: "50%", background: "rgba(255,255,255,.06)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <X size={18} color="#fff" />
          </button>
        </div>
        <p style={{ fontSize: 12.5, color: "rgba(255,255,255,.5)", margin: "0 0 20px" }}>As regioes que voce e a Miris mais querem conhecer 💑</p>

        {items.length > 0 && (
          <button className="uo-btn" onClick={onItinerary} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "12px", borderRadius: 12, marginBottom: 20, fontSize: 14, fontWeight: 600, color: "#0b0e16", background: "linear-gradient(135deg,#22d3ee,#0891b2)", boxShadow: "0 8px 22px rgba(34,211,238,.28)" }}>
            <Route size={16} /> Gerar roteiro do dia a dia
          </button>
        )}

        {items.length === 0 ? (
          <div style={{ textAlign: "center", padding: "40px 16px", color: "rgba(255,255,255,.45)" }}>
            <Heart size={40} color="rgba(255,255,255,.2)" style={{ margin: "0 auto 12px" }} />
            <p style={{ fontSize: 13.5, lineHeight: 1.6 }}>Toque no coracao de uma regiao para adiciona-la aqui e montar o roteiro de voces.</p>
          </div>
        ) : (
          byPark.map((g) => (
            <div key={g.park.id} style={{ marginBottom: 22 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: g.park.accent, letterSpacing: ".08em", textTransform: "uppercase", marginBottom: 10 }}>{g.park.name}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {g.lands.map((l) => {
                  const Icon = iconOf(l.icon);
                  return (
                    <div key={l.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: 10, borderRadius: 12, background: "rgba(255,255,255,.03)", border: "1px solid rgba(255,255,255,.07)" }}>
                      <span onClick={() => onOpenLand(g.park.id, l.id)} className="uo-btn" style={{ flexShrink: 0, width: 40, height: 40, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", background: `linear-gradient(135deg, ${l.accent}, ${l.accent2})` }}>
                        <Icon size={20} color="#fff" strokeWidth={1.8} />
                      </span>
                      <span onClick={() => onOpenLand(g.park.id, l.id)} style={{ flex: 1, fontSize: 13.5, fontWeight: 600, color: "#fff", cursor: "pointer" }}>{l.name.replace("Wizarding World – ", "")}</span>
                      <button className="uo-btn" onClick={() => onRemove(l.id)} title="Remover" style={{ background: "transparent", color: "rgba(255,255,255,.4)", display: "flex", alignItems: "center" }}>
                        <X size={16} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}

        {items.length > 0 && (
          <div style={{ fontSize: 11.5, color: "rgba(255,255,255,.35)", borderTop: "1px solid rgba(255,255,255,.08)", paddingTop: 14, lineHeight: 1.5 }}>
            {items.length} {items.length === 1 ? "regiao salva" : "regioes salvas"} · a lista vale para esta sessao.
          </div>
        )}
      </div>
    </div>
  );
};

/* ===================== Fundo atmosferico (helper) ===================== */
const rootBg = (park: Park | null) => {
  const a = park?.accent ?? "#8b5cf6";
  return `radial-gradient(1200px 600px at 80% -10%, ${a}22, transparent 60%), radial-gradient(900px 520px at -5% 8%, ${a}14, transparent 55%), linear-gradient(180deg, #080b12, #0a0e16)`;
};

/* ===================== Tela do parque (3 modos) ======================= */
type MapMode = "ilustrado" | "real" | "lista";

const ParkScreen: React.FC<{
  park: Park; mode: MapMode; setMode: (m: MapMode) => void; onBack: () => void;
  isFav: (id: string) => boolean; favs: string[]; waits: WaitMap | null; onSelect: (l: Land) => void;
}> = ({ park, mode, setMode, onBack, isFav, favs, waits, onSelect }) => {
  const TABS: { id: MapMode; label: string; icon: React.ReactNode }[] = [
    { id: "ilustrado", label: "Ilustrado", icon: <MapIcon size={15} /> },
    { id: "real", label: "Mapa real", icon: <Satellite size={15} /> },
    { id: "lista", label: "Lista", icon: <List size={15} /> },
  ];
  return (
    <div style={{ paddingTop: 24 }}>
      <button className="uo-btn" onClick={onBack} style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "transparent", color: "rgba(255,255,255,.6)", fontSize: 13, fontWeight: 600, marginBottom: 14, padding: 0 }}>
        <ArrowLeft size={16} /> Todos os parques
      </button>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 14, marginBottom: 22 }}>
        <div>
          <h1 className="uo-display" style={{ margin: 0, fontSize: 44, lineHeight: 0.95, color: "#fff" }}>{park.name}</h1>
          <p style={{ margin: "6px 0 0", fontSize: 14, color: park.accent, fontWeight: 600 }}>{park.tagline}</p>
        </div>
        <div style={{ display: "inline-flex", background: "rgba(255,255,255,.05)", borderRadius: 99, padding: 4, border: "1px solid rgba(255,255,255,.1)" }}>
          {TABS.map((t) => (
            <button key={t.id} className="uo-btn" onClick={() => setMode(t.id)} style={{
              display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 99, fontSize: 13, fontWeight: 600,
              background: mode === t.id ? `linear-gradient(135deg, ${park.accent}, ${park.accent2})` : "transparent",
              color: mode === t.id ? "#fff" : "rgba(255,255,255,.6)",
            }}>
              {t.icon}{t.label}
            </button>
          ))}
        </div>
      </div>

      {mode === "ilustrado"
        ? <IllustratedMap park={park} isFav={isFav} onSelect={onSelect} />
        : mode === "real"
          ? <SatelliteMap park={park} favs={favs} waits={waits} onSelect={onSelect} />
          : <ParkListView park={park} isFav={isFav} onSelect={onSelect} />}

      <div style={{ marginTop: 26 }}>
        <p style={{ textAlign: "center", fontSize: 11, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: "rgba(255,255,255,.4)", marginBottom: 10 }}>Categorias de pontos</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "center" }}>
          {KIND_ORDER.map((k) => {
            const m = POI_KINDS[k];
            return (
              <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "rgba(255,255,255,.6)" }}>
                <span style={{ width: 9, height: 9, borderRadius: "50%", background: m.color }} /> {m.emoji} {m.label}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/* ===================== Home (selecao de parques) ====================== */
const Home: React.FC<{ onOpen: (id: string) => void }> = ({ onOpen }) => (
  <div style={{ paddingTop: 36 }}>
    <div className="uo-fade" style={{ textAlign: "center", maxWidth: 680, margin: "0 auto 38px" }}>
      <span style={{ display: "inline-block", fontSize: 12, fontWeight: 600, letterSpacing: ".22em", textTransform: "uppercase", color: "rgba(255,255,255,.5)", marginBottom: 14 }}>Orlando · Florida</span>
      <h1 className="uo-display" style={{ margin: 0, fontSize: "clamp(44px, 9vw, 86px)", lineHeight: 0.9, color: "#fff" }}>
        Explorador{" "}
        <span style={{ background: "linear-gradient(135deg,#fbbf24,#10b981,#8b5cf6)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", backgroundClip: "text" }}>Universal</span>
      </h1>
      <p style={{ margin: "16px auto 0", fontSize: 15.5, lineHeight: 1.6, color: "rgba(255,255,255,.65)", maxWidth: 540 }}>
        Os 3 parques tematicos, regiao por regiao. Abra um parque, escolha o mapa e explore cada land — atracoes, shows, restaurantes, marcos, lojas e experiencias, todos com fotos.
      </p>
      <p style={{ margin: "14px 0 0", fontSize: 13, color: "rgba(255,255,255,.4)" }}>
        Feito para <strong style={{ color: "rgba(255,255,255,.72)" }}>Gabriel &amp; Miris</strong> explorarem juntos 💑
      </p>
    </div>

    <div style={{ display: "grid", gap: 18, gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
      {PARKS.map((p, i) => (
        <ParkCard key={p.id} park={p} index={i} onOpen={() => onOpen(p.id)} />
      ))}
    </div>
  </div>
);

/* ===================== Roteiro (itinerario) ========================== */
const hasThrill = (l: Land) => l.pois.some((p) => p.kind === "ride" && p.intensity === "thrill");
const ridesOf = (l: Land) => l.pois.filter((p) => p.kind === "ride");

const itineraryGroups = (favIds: string[]): { park: Park; lands: Land[] }[] =>
  PARKS.map((p) => ({ park: p, lands: p.lands.filter((l) => favIds.includes(l.id)) }))
    .filter((g) => g.lands.length > 0)
    .map((g) => ({ ...g, lands: [...g.lands].sort((a, b) => Number(hasThrill(b)) - Number(hasThrill(a))) }));

const buildItineraryText = (groups: { park: Park; lands: Land[] }[]): string => {
  const out: string[] = ["ROTEIRO UNIVERSAL ORLANDO — Gabriel & Miris", ""];
  groups.forEach((g, i) => {
    out.push(`DIA ${i + 1} · ${g.park.name}`);
    g.lands.forEach((l) => {
      const head = ridesOf(l).slice(0, 3).map((r) => r.name).join(", ");
      out.push(`  • ${l.name.replace("Wizarding World – ", "")}${head ? " — " + head : ""}`);
      out.push(`    Dica: ${l.tip}`);
    });
    out.push("");
  });
  out.push("Gerado pelo Explorador Universal Orlando.");
  return out.join("\n");
};

const ItineraryView: React.FC<{ favIds: string[]; onClose: () => void; onOpenLand: (p: string, l: string) => void }> = ({ favIds, onClose, onOpenLand }) => {
  const [copied, setCopied] = useState(false);
  const groups = itineraryGroups(favIds);
  const totalLands = groups.reduce((n, g) => n + g.lands.length, 0);
  const copy = () => {
    try {
      navigator.clipboard.writeText(buildItineraryText(groups));
      setCopied(true); setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard pode estar bloqueado no sandbox */ }
  };
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 120, display: "flex", alignItems: "flex-end", justifyContent: "center", background: "rgba(4,6,12,.74)", backdropFilter: "blur(6px)", animation: "uo-overlay .25s ease both" }}>
      <div onClick={(ev) => ev.stopPropagation()} className="uo-scroll" style={{ width: "100%", maxWidth: 620, maxHeight: "93vh", overflowY: "auto", background: "#0e1320", border: "1px solid rgba(255,255,255,.1)", borderRadius: "24px 24px 0 0", animation: "uo-fade-up .35s cubic-bezier(.2,.7,.2,1) both", padding: "22px 20px 28px" }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
          <h2 className="uo-display" style={{ margin: 0, fontSize: 30, color: "#fff", display: "flex", alignItems: "center", gap: 9 }}>
            <Route size={22} color="#10b981" /> Roteiro dia a dia
          </h2>
          <button className="uo-btn" onClick={onClose} style={{ width: 36, height: 36, borderRadius: "50%", background: "rgba(255,255,255,.06)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <X size={18} color="#fff" />
          </button>
        </div>
        <p style={{ fontSize: 12.5, color: "rgba(255,255,255,.5)", margin: "0 0 18px" }}>
          {totalLands} {totalLands === 1 ? "regiao" : "regioes"} em {groups.length} {groups.length === 1 ? "dia" : "dias"} · ordenado por prioridade de rope drop (mais radicais primeiro).
        </p>

        {groups.length === 0 ? (
          <div style={{ textAlign: "center", padding: "36px 16px", color: "rgba(255,255,255,.45)" }}>
            <CalendarDays size={40} color="rgba(255,255,255,.2)" style={{ margin: "0 auto 12px" }} />
            <p style={{ fontSize: 13.5, lineHeight: 1.6 }}>Adicione regioes a Nossa Lista para gerar um roteiro.</p>
          </div>
        ) : (
          groups.map((g, di) => (
            <div key={g.park.id} style={{ marginBottom: 20, border: `1px solid ${g.park.accent}33`, borderRadius: 16, overflow: "hidden", background: "rgba(255,255,255,.02)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 11, padding: "13px 15px", background: `linear-gradient(135deg, ${g.park.accent}22, transparent)`, borderBottom: "1px solid rgba(255,255,255,.06)" }}>
                <span className="uo-display" style={{ fontSize: 22, lineHeight: 1, color: "#0b0e16", background: g.park.accent, borderRadius: 9, padding: "5px 10px", letterSpacing: ".03em" }}>DIA {di + 1}</span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 700, color: "#fff" }}>{g.park.name}</div>
                  <div style={{ fontSize: 11.5, color: "rgba(255,255,255,.5)" }}>{g.lands.length} {g.lands.length === 1 ? "regiao" : "regioes"}</div>
                </div>
              </div>
              <div style={{ padding: "6px 12px 12px" }}>
                {g.lands.map((l, li) => {
                  const Icon = iconOf(l.icon);
                  const heads = ridesOf(l).slice(0, 3);
                  const first = li === 0 && hasThrill(l);
                  return (
                    <div key={l.id} className="uo-listcard" onClick={() => onOpenLand(g.park.id, l.id)} style={{ display: "flex", gap: 11, padding: "11px 8px", borderRadius: 10, alignItems: "flex-start", borderBottom: li < g.lands.length - 1 ? "1px solid rgba(255,255,255,.05)" : "none" }}>
                      <span style={{ flexShrink: 0, width: 38, height: 38, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", background: `linear-gradient(135deg, ${l.accent}, ${l.accent2})` }}>
                        <Icon size={19} color="#fff" strokeWidth={1.8} />
                      </span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                          <span style={{ fontSize: 14, fontWeight: 600, color: "#fff" }}>{l.name.replace("Wizarding World – ", "")}</span>
                          {first && <span style={{ fontSize: 9.5, fontWeight: 700, color: "#0b0e16", background: "#ef4444", borderRadius: 99, padding: "2px 7px", letterSpacing: ".04em" }}>▶ COMECE AQUI · ROPE DROP</span>}
                        </div>
                        {heads.length > 0 && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 6 }}>
                            {heads.map((r) => (
                              <span key={r.name} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, fontWeight: 600, color: r.intensity === "thrill" ? "#fca5a5" : "rgba(255,255,255,.7)", background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.1)", borderRadius: 99, padding: "2px 8px" }}>
                                🎢 {r.name.split(":")[0].split(" – ")[0].slice(0, 26)}
                              </span>
                            ))}
                          </div>
                        )}
                        <div style={{ display: "flex", gap: 7, marginTop: 7 }}>
                          <Lightbulb size={13} color={g.park.accent} style={{ flexShrink: 0, marginTop: 2 }} />
                          <span style={{ fontSize: 12, color: "rgba(255,255,255,.6)", lineHeight: 1.5 }}>{l.tip}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}

        {groups.length > 0 && (
          <>
            <button className="uo-btn" onClick={copy} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "12px", borderRadius: 12, fontSize: 14, fontWeight: 600, color: copied ? "#fff" : "#0b0e16", background: copied ? "linear-gradient(135deg,#10b981,#059669)" : "linear-gradient(135deg,#22d3ee,#0891b2)", marginBottom: 10 }}>
              {copied ? <><Check size={16} /> Roteiro copiado!</> : <><Copy size={16} /> Copiar roteiro (texto)</>}
            </button>
            <p style={{ fontSize: 11, color: "rgba(255,255,255,.35)", textAlign: "center", lineHeight: 1.5 }}>
              1 parque = 1 dia. Toque em uma regiao para abrir os detalhes. Sem horarios oficiais — confira o app da Universal antes da viagem.
            </p>
          </>
        )}
      </div>
    </div>
  );
};

/* ===================== Lightbox (visor ampliado) ===================== */
const Lightbox: React.FC<{ data: LightboxData | null; onClose: () => void }> = ({ data, onClose }) => {
  const [failed, setFailed] = useState(false);
  if (!data) return null;
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 130, display: "flex", alignItems: "center", justifyContent: "center", padding: 20, background: "rgba(3,5,10,.93)", backdropFilter: "blur(8px)", animation: "uo-overlay .2s ease both" }}>
      <button className="uo-btn" onClick={onClose} aria-label="Fechar" style={{ position: "absolute", top: 16, right: 16, width: 42, height: 42, borderRadius: "50%", background: "rgba(255,255,255,.1)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 2 }}>
        <X size={22} color="#fff" />
      </button>
      <div onClick={(ev) => ev.stopPropagation()} style={{ maxWidth: "min(1100px, 94vw)", maxHeight: "92vh", display: "flex", flexDirection: "column", gap: 12, animation: "uo-zoom .28s cubic-bezier(.2,.7,.2,1) both" }}>
        <div style={{ borderRadius: 16, overflow: "hidden", border: "1px solid rgba(255,255,255,.14)", background: "#0c1018", boxShadow: "0 30px 80px rgba(0,0,0,.6)" }}>
          {!failed ? (
            <img src={data.src} alt={data.title ?? "imagem"} referrerPolicy="no-referrer" onError={() => setFailed(true)} style={{ display: "block", maxWidth: "100%", maxHeight: "78vh", objectFit: "contain", margin: "0 auto" }} />
          ) : (
            <div style={{ padding: "48px 28px", textAlign: "center", color: "rgba(255,255,255,.6)", fontSize: 14, lineHeight: 1.6 }}>
              Nao foi possivel carregar a imagem em alta resolucao aqui.{data.href ? " Use o link abaixo para abrir na fonte." : ""}
            </div>
          )}
        </div>
        {(data.title || data.href) && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
            <div style={{ minWidth: 0 }}>
              {data.title && <div style={{ fontSize: 15, fontWeight: 700, color: "#fff" }}>{data.title}</div>}
              {data.subtitle && <div style={{ fontSize: 12.5, color: "rgba(255,255,255,.55)", marginTop: 2 }}>{data.subtitle}</div>}
            </div>
            {data.href && (
              <a className="uo-link" href={data.href} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: "#fff", background: "rgba(255,255,255,.08)", border: "1px solid rgba(255,255,255,.14)", padding: "8px 13px", borderRadius: 99, textDecoration: "none", whiteSpace: "nowrap" }}>
                {data.hrefLabel ?? "Abrir fonte"} <ExternalLink size={14} />
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/* ============================== APP =================================== */
export default function App() {
  const [parkId, setParkId] = useState<string | null>(null);
  const [landId, setLandId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [favs, setFavs] = useState<string[]>(() => loadFavs());
  const [mode, setMode] = useState<MapMode>("ilustrado");
  const [lightbox, setLightbox] = useState<LightboxData | null>(null);
  const [itineraryOpen, setItineraryOpen] = useState(false);
  const [waits, setWaits] = useState<WaitMap | null>(null);

  const park = useMemo(() => PARKS.find((p) => p.id === parkId) ?? null, [parkId]);
  const landEntry = useMemo(() => (landId ? ALL_LANDS.find((x) => x.land.id === landId) ?? null : null), [landId]);

  const isFav = (id: string) => favs.includes(id);
  const toggleFav = (id: string) => setFavs((f) => {
    const next = f.includes(id) ? f.filter((x) => x !== id) : [...f, id];
    safeStore.set(FAVS_KEY, JSON.stringify(next));
    apiSaveFavs(next);
    return next;
  });

  const openPark = (id: string) => { setParkId(id); setMode("ilustrado"); try { window.scrollTo(0, 0); } catch (e) {} };
  const backHome = () => { setParkId(null); setLandId(null); };
  const openLandGlobal = (pId: string, lId: string) => { setParkId(pId); setLandId(lId); setDrawerOpen(false); };

  // carrega a lista do backend ao abrir (sincroniza entre dispositivos)
  useEffect(() => {
    let alive = true;
    apiGetFavs().then((srv) => {
      if (alive && srv) { setFavs(srv); safeStore.set(FAVS_KEY, JSON.stringify(srv)); }
    });
    return () => { alive = false; };
  }, []);

  // filas ao vivo: busca ao abrir um parque e atualiza a cada 90s
  useEffect(() => {
    const qid = park?.queueId;
    setWaits(null);
    if (!qid) return;
    let alive = true;
    const load = () => apiGetWaits(qid).then((w) => { if (alive) setWaits(w); });
    load();
    const t = window.setInterval(load, 90000);
    return () => { alive = false; window.clearInterval(t); };
  }, [park?.queueId]);

  return (
    <LightboxCtx.Provider value={setLightbox}>
    <div className="uo-root" style={{ minHeight: "100vh", background: rootBg(park), color: "#fff", position: "relative" }}>
      <style>{CSS}</style>

      <div style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 0, opacity: 0.55, background: "radial-gradient(600px 300px at 12% 88%, rgba(16,185,129,.08), transparent 60%), radial-gradient(520px 300px at 92% 72%, rgba(139,92,246,.09), transparent 60%)" }} />

      <header style={{ position: "sticky", top: 0, zIndex: 50, backdropFilter: "blur(12px)", background: "rgba(8,11,18,.72)", borderBottom: "1px solid rgba(255,255,255,.07)" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto", padding: "12px 18px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <button className="uo-btn" onClick={backHome} style={{ background: "transparent", display: "flex", alignItems: "center", gap: 10, padding: 0 }}>
            <span style={{ width: 34, height: 34, borderRadius: 9, background: "linear-gradient(135deg,#8b5cf6,#4338ca)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <MapIcon size={18} color="#fff" />
            </span>
            <span style={{ textAlign: "left", lineHeight: 1 }}>
              <span className="uo-display" style={{ display: "block", fontSize: 17, color: "#fff", letterSpacing: ".04em" }}>UNIVERSAL ORLANDO</span>
              <span style={{ display: "block", fontSize: 10, color: "rgba(255,255,255,.45)", letterSpacing: ".2em", textTransform: "uppercase", marginTop: 2 }}>Explorador de Parques</span>
            </span>
          </button>
          <button className="uo-btn" onClick={() => setDrawerOpen(true)} style={{ position: "relative", display: "flex", alignItems: "center", gap: 7, padding: "9px 14px", borderRadius: 99, background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.1)", color: "#fff", fontSize: 13, fontWeight: 600 }}>
            <Heart size={15} color="#ef4444" fill={favs.length ? "#ef4444" : "none"} /> Nossa Lista
            {favs.length > 0 && (
              <span style={{ minWidth: 19, height: 19, padding: "0 5px", borderRadius: 99, background: "#ef4444", color: "#fff", fontSize: 11, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>{favs.length}</span>
            )}
          </button>
        </div>
      </header>

      <main style={{ position: "relative", zIndex: 2, maxWidth: 1100, margin: "0 auto", padding: "0 18px 56px" }}>
        {!park
          ? <Home onOpen={openPark} />
          : <ParkScreen park={park} mode={mode} setMode={setMode} onBack={backHome} isFav={isFav} favs={favs} waits={waits} onSelect={(l) => setLandId(l.id)} />}
      </main>

      <footer style={{ position: "relative", zIndex: 2, borderTop: "1px solid rgba(255,255,255,.07)", padding: "20px 18px" }}>
        <p style={{ margin: "0 auto", fontSize: 11.5, color: "rgba(255,255,255,.4)", lineHeight: 1.6, maxWidth: 720, textAlign: "center" }}>
          Foto aérea via <a className="uo-link" href="https://www.esri.com/" target="_blank" rel="noopener noreferrer" style={{ color: "rgba(255,255,255,.6)" }}>Esri World Imagery</a> · mapa de ruas <a className="uo-link" href="https://www.openstreetmap.org" target="_blank" rel="noopener noreferrer" style={{ color: "rgba(255,255,255,.6)" }}>OpenStreetMap</a> · fotos das atrações <a className="uo-link" href="https://en.wikipedia.org" target="_blank" rel="noopener noreferrer" style={{ color: "rgba(255,255,255,.6)" }}>Wikipedia</a>/<a className="uo-link" href="https://commons.wikimedia.org" target="_blank" rel="noopener noreferrer" style={{ color: "rgba(255,255,255,.6)" }}>Wikimedia Commons</a>. Filas em tempo real <strong style={{ color: "rgba(255,255,255,.55)", fontWeight: 600 }}>Powered by <a className="uo-link" href="https://queue-times.com/" target="_blank" rel="noopener noreferrer" style={{ color: "rgba(255,255,255,.7)" }}>Queue-Times.com</a></strong>. Mapas oficiais da Universal sao protegidos por direitos autorais e nao sao reproduzidos — o mapa ilustrado e arte original. Confira horarios e fechamentos no app oficial antes da viagem.
        </p>
      </footer>

      {landEntry && (
        <LandDetail land={landEntry.land} park={landEntry.park} fav={isFav(landEntry.land.id)} waits={waits} onToggleFav={() => toggleFav(landEntry.land.id)} onClose={() => setLandId(null)} />
      )}

      {drawerOpen && (
        <FavoritesDrawer favIds={favs} onClose={() => setDrawerOpen(false)} onRemove={(id) => toggleFav(id)} onOpenLand={openLandGlobal} onItinerary={() => setItineraryOpen(true)} />
      )}

      {itineraryOpen && (
        <ItineraryView favIds={favs} onClose={() => setItineraryOpen(false)} onOpenLand={(p, l) => { setItineraryOpen(false); openLandGlobal(p, l); }} />
      )}

      <Lightbox data={lightbox} onClose={() => setLightbox(null)} />
    </div>
    </LightboxCtx.Provider>
  );
}
