/* Curadoria de fotos reais: POI -> artigo Wikipedia EN. Cada parque pode adicionar entradas aqui. */
import type { Poi } from "./types";

export const POI_WIKI: Record<string, string> = {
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
export const wikiOf = (poi: Poi): string | undefined => poi.wiki ?? POI_WIKI[poi.name];

/* fallback de foto do hero das lands sem photoFile (land.id -> artigo Wikipedia) */
export const LAND_WIKI: Record<string, string> = {
  "usf-minion": "Despicable Me: Minion Mayhem",
  "usf-worldexpo": "Men in Black: Alien Attack",
  "ioa-toonlagoon": "Toon Lagoon",
  "ioa-lostcontinent": "The Lost Continent (Islands of Adventure)",
  "ioa-seuss": "Seuss Landing",
  "usf-dreamworks": "DreamWorks Animation", // sem foto livre no Commons — usa imagem do artigo
};
