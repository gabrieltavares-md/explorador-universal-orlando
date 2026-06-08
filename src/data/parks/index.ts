import type { Park, Land } from "../types";
import { PARK_USF } from "./universal-studios";
import { PARK_IOA } from "./islands-of-adventure";
import { PARK_EPIC } from "./epic-universe";

/* Ordem editorial: Universal -> Disney -> SeaWorld/Busch. Unico ponto de merge ao adicionar parques. */
export const PARKS: Park[] = [PARK_USF, PARK_IOA, PARK_EPIC];

export const ALL_LANDS: { land: Land; park: Park }[] = PARKS.flatMap((p) =>
  p.lands.map((l) => ({ land: l, park: p }))
);
