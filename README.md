# Explorador Universal Orlando

App de planejamento de viagem (3 parques da Universal Orlando: USF, IoA e Epic Universe),
feito para Gabriel & Miris. Frontend React + TypeScript (Vite) + backend Node/Express
com a "Nossa Lista" de favoritos persistida no servidor (sincroniza entre dispositivos).

## Recursos

- **3 modos de mapa por parque**: *Ilustrado* (arte original clicável), *Mapa real*
  (**satélite interativo** via Leaflet + Esri World Imagery, com pan/zoom, marcadores
  das regiões nas coordenadas reais e toggle satélite/ruas) e *Lista*.
- **Filas em tempo real**: tempo de espera ao vivo das atrações (verde/âmbar/vermelho)
  nos marcadores do satélite e nos cards de cada região. Fonte: Queue-Times.com.
- **Fotos reais embutidas**: cada atração mostra uma miniatura real (Wikimedia Commons /
  Wikipedia), com zoom no visor. Quem não tem foto cai num placeholder temático.
- **Roteiro dia a dia** e **Nossa Lista** de favoritos (com sincronização via backend).

## Estrutura

```
.
├─ index.html
├─ package.json
├─ vite.config.ts        # dev: Vite (5173) com proxy /api -> Express (3001)
├─ tsconfig.json
├─ .replit / replit.nix  # configuracao do Replit
├─ src/
│  ├─ main.tsx           # monta o App
│  └─ App.tsx            # o explorador COMPLETO (igual ao atual) + favoritos via API
└─ server/
   └─ index.js           # Express: serve o build + API /api/favorites (JSON em arquivo)
```

## Backend (API)

- `GET  /api/favorites`  -> `{ "favorites": ["usf-diagon", ...] }`
- `POST /api/favorites`  body `{ "favorites": [...] }` -> salva e devolve a lista
- `GET  /api/waits/:id`  -> proxy das filas ao vivo do Queue-Times.com (evita CORS no
  browser; cache em memoria de 60s). `:id` = id do parque (USF=65, IoA=64, Epic=334).

O frontend carrega a lista da API ao abrir e salva a cada mudanca, com **fallback para
localStorage** se a API estiver indisponivel. Persistencia em `server/favorites.json`.

## Rodar localmente

```bash
npm install
npm run dev      # Vite (5173) + Express (3001) juntos
# ou, modo producao:
npm run start    # build + Express servindo tudo numa porta so (PORT ou 3001)
```

## Deploy na Vercel (hospedagem oficial deste projeto)

O frontend (Vite) e servido estatico e o proxy de filas roda como **serverless function**:

- `vercel.json` fixa `framework: vite`, build `vite build`, saida `dist/`.
- `api/waits/[id].js` = a function que substitui o `/api/waits/:id` do Express em producao
  (com cache de borda de 60s via `Cache-Control: s-maxage`).
- `/api/favorites` nao existe na Vercel — a "Nossa Lista" cai no **localStorage** (por
  dispositivo). Para sincronizar entre celulares, o proximo passo e uma tabela no Supabase.

Deploy: conecte o repositorio do GitHub na Vercel (re-deploy automatico a cada `git push`),
ou rode `vercel --prod` na raiz. O `server/index.js` (Express) continua valido para `npm run dev`.

## Subir no Replit

1. No Replit: **Create Repl -> Import** (faca upload desta pasta como ZIP, ou
   conecte um repositorio Git com estes arquivos).
2. O Replit le o `.replit` e roda `npm install && npm run start`
   (build do Vite + Express servindo `dist/` e a API).
3. Clique em **Run**. O preview abre o app; use **Deploy** para ter uma URL publica
   acessivel de qualquer lugar.

> Dica: no Deploy do Replit, o build roda `npm run build` e o start roda
> `node server/index.js` (ver bloco `[deployment]` do `.replit`).

## Observacoes

- **Posicao dos marcadores no satelite**: derivada da caixa geografica de cada parque
  (`bounds` em `src/App.tsx`) aplicada a posicao relativa de cada regiao. E uma 1a versao
  *aproximada* — para cravar com precisao, ajuste `bounds` por parque (ou adicione coords
  por regiao). As posicoes nao alteram o app, so onde o pin aparece sobre a foto aerea.
- **Fontes e atribuicoes** (todas gratuitas, ja creditadas no rodape do app):
  - Foto aerea: **Esri World Imagery** (livre para uso sem fins lucrativos, com credito).
  - Mapa de ruas: **OpenStreetMap**.
  - Fotos das atracoes: **Wikipedia** (REST API) / **Wikimedia Commons**.
  - Filas ao vivo: **Queue-Times.com** (gratis; exige o credito "Powered by Queue-Times.com").
- Mapas oficiais da Universal nao sao reproduzidos — o mapa ilustrado e arte original.
- `favorites.json` e criado automaticamente no primeiro POST.
- Curadoria de fotos: o mapa `POI_WIKI` em `src/App.tsx` liga o nome da atracao ao artigo
  da Wikipedia. Para cobrir mais POIs, basta adicionar entradas la (ou `img:`/`wiki:` no POI).
