import type { Park, Land } from "../types";
import { PARK_USF } from "./universal-studios";
import { PARK_IOA } from "./islands-of-adventure";
import { PARK_EPIC } from "./epic-universe";
import { PARK_MK } from "./magic-kingdom";
import { PARK_EPCOT } from "./epcot";
import { PARK_HS } from "./hollywood-studios";
import { PARK_AK } from "./animal-kingdom";
import { PARK_SW } from "./seaworld-orlando";
import { PARK_BG } from "./busch-gardens-tampa";

/* Ordem editorial: Universal -> Disney -> SeaWorld -> Busch (Tampa). Unico ponto de merge ao adicionar parques. */
export const PARKS: Park[] = [
  PARK_USF, PARK_IOA, PARK_EPIC,          // Universal Orlando
  PARK_MK, PARK_EPCOT, PARK_HS, PARK_AK,  // Walt Disney World
  PARK_SW,                                // SeaWorld Orlando
  PARK_BG,                                // Busch Gardens Tampa (day trip)
];

export const ALL_LANDS: { land: Land; park: Park }[] = PARKS.flatMap((p) =>
  p.lands.map((l) => ({ land: l, park: p }))
);
