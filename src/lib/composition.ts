// Composition d'une sortie autour d'un col (spec 0.4, § 4) : villages de départ selon la distance voulue,
// puis itinéraires (montée seule, aller-retour par la même route, boucles par un autre versant).

import { cap, distance, type LatLng } from './geo';
import { decoderPolyligne, type VersantBiblio } from './bibliotheque';
import { calculerTrace } from './preparation';
import { memeVersant, villagesAutour, type Lieu } from './recherche';

export const TOLERANCE_DEPART = 0.1; // ± 10 % sur la distance voulue
export const TOLERANCE_BOUCLE = 0.15;
export const DISTANCE_MIN_KM = 20;
export const APPROCHE_MIN_M = 1500; // en dessous, on part du pied
export const CANDIDATS_MAX = 6;
export const COULEURS_ITINERAIRES = ['#3a86c8', '#e8912d', '#b05cc8'];

export interface Depart {
  lieu: Lieu;
  approche_m: number; // du village au pied
  total_m: number; // distance de la sortie (aller-retour compris)
  ecart: number; // écart relatif à la distance voulue
  trace: LatLng[]; // approche, du village au pied
}

export interface Itineraire {
  type: 'montee' | 'aller-retour' | 'boucle';
  titre: string;
  passages: LatLng[];
  trace: LatLng[];
  distance_m: number;
  denivele_m: number; // montée jusqu'au col (les approches ne sont pas comptées)
  pente_max: number;
  couverture: number | null; // part couverte par les photos sur la montée
  couleur: string;
}

export function longueur(t: LatLng[]): number {
  let l = 0;
  for (let i = 1; i < t.length; i++) l += distance(t[i - 1], t[i]);
  return l;
}

/** Approche à prévoir pour atteindre la distance voulue. */
export function approcheVoulue(cible_m: number, montee_m: number, allerRetour: boolean): number {
  return allerRetour ? cible_m / 2 - montee_m : cible_m - montee_m;
}

export const totalSortie = (approche_m: number, montee_m: number, allerRetour: boolean) =>
  allerRetour ? 2 * (approche_m + montee_m) : approche_m + montee_m;

export const ecartRelatif = (total: number, cible: number) => (total - cible) / cible;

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

/**
 * Villages à vol d'oiseau entre 55 % et 95 % de l'approche voulue (la route est plus longue que la ligne droite),
 * un par direction autour du pied, les plus proches de 75 % d'abord.
 */
export function choisirCandidats(pied: LatLng, lieux: Lieu[], approche_m: number, max = CANDIDATS_MAX): Lieu[] {
  const parSecteur = new Map<number, { l: Lieu; score: number }>();
  for (const l of lieux) {
    const d = distance(pied, l);
    if (d < 0.55 * approche_m || d > 0.95 * approche_m) continue;
    const secteur = Math.floor(((cap(pied, l) + 22.5) % 360) / 45);
    const score = Math.abs(d - 0.75 * approche_m);
    const actuel = parSecteur.get(secteur);
    if (!actuel || score < actuel.score) parSecteur.set(secteur, { l, score });
  }
  return [...parSecteur.values()]
    .sort((a, b) => a.score - b.score)
    .slice(0, max)
    .map((x) => x.l);
}

/** Une approche qui passe par le col lui-même ne convient pas (on monterait deux fois). */
export function passeParLeCol(approche: LatLng[], sommet: LatLng, marge = 400): boolean {
  return approche.some((p) => distance(p, sommet) < marge);
}

export async function evaluerDepart(
  lieu: Lieu,
  versant: VersantBiblio,
  sommet: LatLng,
  cible_m: number,
  allerRetour: boolean
): Promise<Depart | null> {
  const trace = await calculerTrace([lieu, versant.pied], 'velo');
  if (passeParLeCol(trace, sommet)) return null;
  const approche_m = longueur(trace);
  const total_m = totalSortie(approche_m, versant.longueur_m, allerRetour);
  return { lieu, approche_m, total_m, ecart: ecartRelatif(total_m, cible_m), trace };
}

/** Jusqu'à 3 villages de départ dont la sortie tombe à ± 10 % de la distance voulue. */
export async function proposerDeparts(
  versant: VersantBiblio,
  sommet: LatLng,
  cible_m: number,
  allerRetour: boolean,
  progres?: (texte: string) => void
): Promise<Depart[]> {
  const approche = approcheVoulue(cible_m, versant.longueur_m, allerRetour);
  if (approche < APPROCHE_MIN_M) {
    // La montée suffit à faire la distance : on part du pied.
    const lieu: Lieu = { nom: versant.depart, detail: 'au pied du col', lat: versant.pied.lat, lng: versant.pied.lng };
    const total_m = totalSortie(0, versant.longueur_m, allerRetour);
    return [{ lieu, approche_m: 0, total_m, ecart: ecartRelatif(total_m, cible_m), trace: [versant.pied] }];
  }
  progres?.('Recherche des villages');
  const lieux = await villagesAutour(versant.pied, approche);
  const candidats = choisirCandidats(versant.pied, lieux, approche);
  const res: Depart[] = [];
  for (let i = 0; i < candidats.length; i++) {
    progres?.(`Calcul des approches ${i + 1}/${candidats.length}`);
    try {
      const d = await evaluerDepart(candidats[i], versant, sommet, cible_m, allerRetour);
      if (d && Math.abs(d.ecart) <= TOLERANCE_DEPART) res.push(d);
    } catch {
      /* village sans itinéraire : on passe */
    }
  }
  return res.sort((a, b) => Math.abs(a.ecart) - Math.abs(b.ecart)).slice(0, 3);
}

const fmtKm = (m: number) => `${Math.round(m / 1000)} km`;

/** Itinéraires depuis un village : montée seule, ou aller-retour et boucles par un autre versant. */
export async function proposerItineraires(
  nomCol: string,
  sommet: LatLng,
  versant: VersantBiblio,
  autres: VersantBiblio[],
  depart: Depart,
  cible_m: number,
  allerRetour: boolean,
  progres?: (texte: string) => void
): Promise<Itineraire[]> {
  const montee = decoderPolyligne(versant.trace);
  const via = pointsDePassage(montee);
  const V = { lat: depart.lieu.lat, lng: depart.lieu.lng };
  const depuisPied = depart.approche_m === 0;
  const base = {
    denivele_m: versant.denivele_m,
    pente_max: versant.pente_max,
    couverture: versant.couverture
  };
  if (!allerRetour) {
    return [
      {
        ...base,
        type: 'montee',
        titre: `${nomCol} depuis ${depart.lieu.nom}`,
        passages: depuisPied ? [versant.pied, ...via, sommet] : [V, versant.pied, ...via, sommet],
        trace: [...depart.trace, ...montee],
        distance_m: depart.total_m,
        couleur: COULEURS_ITINERAIRES[0]
      }
    ];
  }
  const aller = depuisPied ? [versant.pied, ...via, sommet] : [V, versant.pied, ...via, sommet];
  const res: Itineraire[] = [
    {
      ...base,
      type: 'aller-retour',
      titre: `${nomCol}, aller-retour depuis ${depart.lieu.nom}`,
      passages: [...aller, ...[...aller].reverse().slice(1)],
      trace: [...depart.trace, ...montee, ...[...montee].reverse(), ...[...depart.trace].reverse()],
      distance_m: depart.total_m,
      couleur: COULEURS_ITINERAIRES[0]
    }
  ];
  const boucles: (Itineraire & { ecart: number })[] = [];
  const candidats = autres.filter((w) => w.trace !== versant.trace && !memeVersant(decoderPolyligne(w.trace), montee));
  for (let i = 0; i < candidats.length; i++) {
    const w = candidats[i];
    progres?.(`Boucles possibles ${i + 1}/${candidats.length}`);
    const descente = decoderPolyligne(w.trace).reverse();
    let retour: LatLng[];
    try {
      retour = await calculerTrace([w.pied, V], 'velo');
    } catch {
      continue;
    }
    if (passeParLeCol(retour, sommet)) continue;
    const total = depart.approche_m + versant.longueur_m + w.longueur_m + longueur(retour);
    const ecart = ecartRelatif(total, cible_m);
    if (Math.abs(ecart) > TOLERANCE_BOUCLE) continue;
    boucles.push({
      ...base,
      type: 'boucle',
      titre: `${nomCol}, boucle par ${w.depart} (${fmtKm(total)})`,
      passages: [...aller, ...pointsDePassage(descente), w.pied, V],
      trace: [...depart.trace, ...montee, ...descente, ...retour],
      distance_m: total,
      couleur: '',
      ecart
    });
  }
  boucles
    .sort((a, b) => Math.abs(a.ecart) - Math.abs(b.ecart))
    .slice(0, 2)
    .forEach(({ ecart: _e, ...b }, k) => res.push({ ...b, couleur: COULEURS_ITINERAIRES[k + 1] }));
  return res;
}
