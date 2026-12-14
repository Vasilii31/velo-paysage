// Composition d'une sortie autour d'un col (spec 0.6, § 3) : à partir d'un départ préchargé et d'un choix
// (aller-retour par un versant, ou montée par un versant et descente par un autre), ou la montée seule.

import { decoderPolyligne, type VersantBiblio } from './bibliotheque';
import type { ChoixSortie, Depart } from './departs';
import { distance, type LatLng } from './geo';
import { calculerTrace } from './preparation';

export const DISTANCE_MIN_KM = 10; // spec 0.6, R5
export const DISTANCE_MAX_KM = 150;
export const COULEUR_TYPE = { montee: '#3a86c8', 'aller-retour': '#3a86c8', traversee: '#b05cc8' } as const;

export interface Itineraire {
  type: 'montee' | 'aller-retour' | 'traversee';
  titre: string;
  passages: LatLng[];
  trace: LatLng[];
  distance_m: number;
  denivele_m: number; // montées au col (les approches ne sont pas comptées)
  pente_max: number;
  couverture: number | null; // part couverte par les photos sur les montées
  couleur: string;
}

export function longueur(t: LatLng[]): number {
  let l = 0;
  for (let i = 1; i < t.length; i++) l += distance(t[i - 1], t[i]);
  return l;
}

/** Points de passage tous les `pas` mètres le long d'une trace (pour suivre la même route). */
export function pointsDePassage(trace: LatLng[], pas = 2000): LatLng[] {
  const res: LatLng[] = [];
  let cumul = 0;
  let prochain = pas;
  for (let i = 1; i < trace.length; i++) {
    cumul += distance(trace[i - 1], trace[i]);
    if (cumul >= prochain) {
      res.push(trace[i]);
      prochain += pas;
    }
  }
  return res;
}

/** Une trace qui passe par le col lui-même (on monterait deux fois). */
export function passeParLeCol(trace: LatLng[], sommet: LatLng, marge = 400): boolean {
  return trace.some((p) => distance(p, sommet) < marge);
}

const minCouverture = (vs: VersantBiblio[]) =>
  vs.some((v) => v.couverture === null) ? null : Math.min(...vs.map((v) => v.couverture as number));

/** La montée seule, du pied au sommet (spec 0.6, Q11). */
export function itineraireMontee(nomCol: string, sommet: LatLng, versant: VersantBiblio, nomVersant: string): Itineraire {
  const montee = decoderPolyligne(versant.trace);
  return {
    type: 'montee',
    titre: `${nomCol} par ${nomVersant}`,
    passages: [versant.pied, ...pointsDePassage(montee), sommet],
    trace: montee,
    distance_m: versant.longueur_m,
    denivele_m: versant.denivele_m,
    pente_max: versant.pente_max,
    couverture: versant.couverture,
    couleur: COULEUR_TYPE.montee
  };
}

/**
 * La sortie retenue depuis un départ (spec 0.6, § 3.4) : approche et retour calculés par la route,
 * montée et descente reprises de la bibliothèque. La distance finale est celle de la trace complète.
 */
export async function itineraireDepuis(
  nomCol: string,
  sommet: LatLng,
  versants: VersantBiblio[],
  depart: Depart,
  choix: ChoixSortie,
  calcul: typeof calculerTrace = calculerTrace
): Promise<Itineraire> {
  const V: LatLng = { lat: depart.lat, lng: depart.lng };
  const vm = versants[choix.montee];
  const vd = versants[choix.descente];
  const montee = decoderPolyligne(vm.trace);
  const descente = decoderPolyligne(vd.trace).reverse();
  const approche = depart.pied === choix.montee ? [] : await calcul([V, vm.pied], 'velo');
  const allerRetour = choix.montee === choix.descente;
  const retour =
    depart.pied === choix.descente ? [] : allerRetour ? [...approche].reverse() : await calcul([vd.pied, V], 'velo');
  const viaM = pointsDePassage(montee);
  const viaD = pointsDePassage(descente);
  const passages: LatLng[] = [
    ...(approche.length ? [V] : []),
    vm.pied,
    ...viaM,
    sommet,
    ...viaD,
    vd.pied,
    ...(retour.length ? [V] : [])
  ];
  const trace = [...approche, ...montee, ...descente, ...retour];
  return {
    type: allerRetour ? 'aller-retour' : 'traversee',
    titre: `${nomCol} : ${choix.titre.charAt(0).toLowerCase()}${choix.titre.slice(1)}, depuis ${depart.nom}`,
    passages,
    trace,
    distance_m: Math.round(longueur(trace)),
    denivele_m: choix.denivele_m,
    pente_max: Math.max(vm.pente_max, vd.pente_max),
    couverture: minCouverture(allerRetour ? [vm] : [vm, vd]),
    couleur: allerRetour ? COULEUR_TYPE['aller-retour'] : COULEUR_TYPE.traversee
  };
}
