/* Tipos de dados do Orlando Explorer — compartilhados entre App.tsx e os modulos de parque. */
export type PoiKind = "ride" | "show" | "dining" | "landmark" | "shop" | "experience";
export type Intensity = "thrill" | "family";

export interface Poi {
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

export interface Land {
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

export interface Park {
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
  mapNote?: string;                              // aviso opcional no mapa real (ex: imagem de satelite desatualizada)
  bounds: { n: number; s: number; e: number; w: number }; // caixa geografica p/ posicionar as lands no satelite
  lands: Land[];
}
