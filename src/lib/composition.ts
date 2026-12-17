// Sortie autour d'un col (spec 0.7, § 2) : la montée d'un versant, seule ou suivie de la descente
// d'un autre versant. Tout vient de la bibliothèque : aucun calcul d'itinéraire.

import { decoderPolyligne, type VersantBiblio } from './bibliotheque';
import { distance, type LatLng } from './geo';
import { vitesse } from './effort';
import type { Reglages } from './reglages';

export const CADENCE_ESTIMATION = 60; // tours/min pour la durée estimée du résumé

export interface Sortie {
  montee: number; // indice du versant monté
  descente: number | null; // indice du versant descendu, null : la séance s'arrête au sommet
  titre: string; // « Col du Portillon : montée par Bossòst, descente par Bagnères-de-Luchon »
  sous_titre: string; // « montée par Bossòst, descente par … »
  trace: LatLng[]; // pour la carte (tracés de la tuile)
  distance_m: number;
  denivele_m: number; // montée seule (la descente se fait au niveau 1)
  duree_s: number | null; // estimée à 60 tr/min, null sans réglages
}

export function longueur(t: LatLng[]): number {
  let l = 0;
  for (let i = 1; i < t.length; i++) l += distance(t[i - 1], t[i]);
  return l;
}

/** Durée estimée d'un versant à cadence constante, d'après le modèle de vitesse de la séance. */
export function dureeVersant(v: Pick<VersantBiblio, 'longueur_m' | 'pente_moyenne'>, sens: 'montee' | 'descente', r: Reglages): number {
  const vit = vitesse(CADENCE_ESTIMATION, sens === 'montee' ? v.pente_moyenne : -v.pente_moyenne, r);
  return vit > 0 ? v.longueur_m / vit : 0;
}

export function sortieDeVersants(
  nomCol: string,
  versants: VersantBiblio[],
  noms: string[],
  montee: number,
  descente: number | null,
  r: Reglages | null = null
): Sortie {
  const vm = versants[montee];
  const vd = descente === null ? null : versants[descente];
  const sous_titre = vd ? `montée par ${noms[montee]}, descente par ${noms[descente!]}` : `montée par ${noms[montee]}`;
  const trace = [...decoderPolyligne(vm.trace), ...(vd ? decoderPolyligne(vd.trace).reverse() : [])];
  return {
    montee,
    descente,
    titre: `${nomCol} : ${sous_titre}`,
    sous_titre,
    trace,
    distance_m: vm.longueur_m + (vd?.longueur_m ?? 0),
    denivele_m: vm.denivele_m,
    duree_s: r ? dureeVersant(vm, 'montee', r) + (vd ? dureeVersant(vd, 'descente', r) : 0) : null
  };
}

/** « 1 h 05 », « 45 min ». */
export function dureeTexte(s: number): string {
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}
