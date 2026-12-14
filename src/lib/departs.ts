// Départs préchargés autour d'un col et sorties possibles depuis un départ (spec 0.6, § 2 et § 3).
// Ce module sert à l'app et au script de construction de la bibliothèque.

import type { LatLng } from './geo';

/**
 * Un départ dans une tuile de la bibliothèque, en format compact (distances en hectomètres) :
 * a[i] = départ → pied du versant i, r[i] = pied du versant i → départ (-1 : pas de route),
 * xa / xr = drapeaux (bit i) : cette route passe par le col.
 */
export interface DepartCompact {
  n: string; // nom
  la: number;
  lo: number;
  p?: number; // pied du versant n° p (départ « au pied »)
  a: number[];
  r: number[];
  xa: number;
  xr: number;
}

export interface Depart {
  nom: string;
  lat: number;
  lng: number;
  pied: number | null; // n° du versant dont c'est le pied
  aller_m: (number | null)[]; // départ → pied de chaque versant
  retour_m: (number | null)[]; // pied de chaque versant → départ
  approcheParCol: boolean[]; // la route départ → pied i passe par le col
  retourParCol: boolean[]; // la route pied i → départ passe par le col
}

export const RAYON_DEPARTS_M = 30_000; // distance par la route au pied d'un versant (Q4)
export const DEPARTS_MAX = 25;
export const MARGE_PAR_COL_M = 1000;
export const TOLERANCE_MISE_EN_AVANT = 0.1;
export const FACTEUR_MAX = 2;
export const CHOIX_MAX = 4;

const hm = (m: number | null) => (m === null || !Number.isFinite(m) ? -1 : Math.round(m / 100));
const deHm = (x: number) => (x < 0 ? null : x * 100);
const bits = (t: boolean[]) => t.reduce((acc, b, i) => acc | (b ? 1 << i : 0), 0);
const deBits = (x: number, n: number) => Array.from({ length: n }, (_, i) => !!(x & (1 << i)));

export function compacter(d: Depart): DepartCompact {
  return {
    n: d.nom,
    la: +d.lat.toFixed(5),
    lo: +d.lng.toFixed(5),
    ...(d.pied !== null ? { p: d.pied } : {}),
    a: d.aller_m.map(hm),
    r: d.retour_m.map(hm),
    xa: bits(d.approcheParCol),
    xr: bits(d.retourParCol)
  };
}

export function deplier(c: DepartCompact): Depart {
  const n = c.a.length;
  return {
    nom: c.n,
    lat: c.la,
    lng: c.lo,
    pied: c.p ?? null,
    aller_m: c.a.map(deHm),
    retour_m: c.r.map(deHm),
    approcheParCol: deBits(c.xa, n),
    retourParCol: deBits(c.xr, n)
  };
}

/**
 * Une route A → B passe par le col quand elle est à peu près aussi longue que A → col → B (§ 2.2).
 * dAC = A → col, dCB = col → B, dAB = A → B.
 */
export function passeParCol(dAB: number | null, dAC: number | null, dCB: number | null, marge = MARGE_PAR_COL_M): boolean {
  if (dAB === null || dAC === null || dCB === null) return false;
  return dAB >= dAC + dCB - marge;
}

/**
 * Départ à partir d'une matrice de distances : indices du départ, du col et des pieds des versants
 * dans la matrice m (m[i][j] = distance de i à j, null si pas de route).
 */
export function departDeMatrice(
  nom: string,
  p: LatLng,
  m: (number | null)[][],
  iDepart: number,
  iCol: number,
  iPieds: number[],
  pied: number | null = null
): Depart {
  const aller = iPieds.map((j) => (j === iDepart ? 0 : m[iDepart][j]));
  const retour = iPieds.map((j) => (j === iDepart ? 0 : m[j][iDepart]));
  return {
    nom,
    lat: p.lat,
    lng: p.lng,
    pied,
    aller_m: aller,
    retour_m: retour,
    approcheParCol: iPieds.map((j, k) => j !== iDepart && passeParCol(aller[k], m[iDepart][iCol], m[iCol][j])),
    retourParCol: iPieds.map((j, k) => j !== iDepart && passeParCol(retour[k], m[j][iCol], m[iCol][iDepart]))
  };
}

// --- Sorties possibles depuis un départ (§ 3.2 et § 3.3)

export interface VersantChoix {
  nom: string; // nom du versant (§ 2.5)
  longueur_m: number;
  denivele_m: number;
}

export interface ChoixSortie {
  montee: number; // n° du versant monté
  descente: number; // n° du versant descendu (= montee pour un aller-retour)
  titre: string;
  distance_m: number;
  denivele_m: number; // montées au col (approches non comptées)
  raison: string | null; // choix impossible : pourquoi
}

export const RAISON_APPROCHE = 'l’approche passerait par le col';
export const RAISON_RETOUR = 'le retour repasserait par le col';
export const RAISON_PAS_DE_ROUTE = 'pas de route jusqu’au pied';
export const RAISON_TROP_LONG = 'plus de 2 fois ta distance';
export const RAISON_UN_VERSANT = 'un seul versant connu pour ce col';

/** Noms des versants, rendus distincts si deux versants portent le même. */
export function nomsVersants(noms: string[]): string[] {
  const vus = new Map<string, number>();
  return noms.map((n) => {
    const k = (vus.get(n) ?? 0) + 1;
    vus.set(n, k);
    return k > 1 ? `${n} (${k})` : n;
  });
}

export function tousLesChoix(d: Depart, versants: VersantChoix[], cible_m: number): ChoixSortie[] {
  const noms = nomsVersants(versants.map((v) => v.nom));
  const res: ChoixSortie[] = [];
  for (let i = 0; i < versants.length; i++) {
    const a = d.aller_m[i];
    const r = d.retour_m[i] ?? a;
    const dist = a === null || r === null ? 0 : a + 2 * versants[i].longueur_m + r;
    res.push({
      montee: i,
      descente: i,
      titre: `Aller-retour par ${noms[i]}`,
      distance_m: dist,
      denivele_m: versants[i].denivele_m,
      raison: a === null ? RAISON_PAS_DE_ROUTE : d.approcheParCol[i] ? RAISON_APPROCHE : null
    });
  }
  for (let i = 0; i < versants.length; i++) {
    for (let j = 0; j < versants.length; j++) {
      if (i === j) continue;
      const a = d.aller_m[i];
      const r = d.retour_m[j];
      res.push({
        montee: i,
        descente: j,
        titre: `Montée par ${noms[i]}, descente par ${noms[j]}`,
        distance_m: a === null || r === null ? 0 : a + versants[i].longueur_m + versants[j].longueur_m + r,
        denivele_m: versants[i].denivele_m + versants[j].denivele_m,
        raison:
          a === null || r === null ? RAISON_PAS_DE_ROUTE : d.approcheParCol[i] ? RAISON_APPROCHE : d.retourParCol[j] ? RAISON_RETOUR : null
      });
    }
  }
  for (const c of res) if (!c.raison && c.distance_m > FACTEUR_MAX * cible_m) c.raison = RAISON_TROP_LONG;
  return res;
}

const ecartAbs = (c: ChoixSortie, cible: number) => Math.abs(c.distance_m - cible);

/** Choix possibles (4 au plus, du plus proche au plus éloigné de la distance voulue) et choix impossibles. */
export function choixDepuis(
  d: Depart,
  versants: VersantChoix[],
  cible_m: number
): { possibles: ChoixSortie[]; impossibles: ChoixSortie[] } {
  const tous = tousLesChoix(d, versants, cible_m);
  const possibles = tous
    .filter((c) => !c.raison)
    .sort((a, b) => ecartAbs(a, cible_m) - ecartAbs(b, cible_m))
    .slice(0, CHOIX_MAX);
  const impossibles = tous.filter((c) => c.raison);
  if (versants.length === 1)
    impossibles.push({ montee: 0, descente: 0, titre: 'Montée par un versant, descente par un autre', distance_m: 0, denivele_m: 0, raison: RAISON_UN_VERSANT });
  return { possibles, impossibles };
}

/** Distance affichée sur l'étiquette d'un départ : aller-retour par le versant le plus proche (§ 3.1). */
export function distanceEtiquette(d: Depart, versants: VersantChoix[]): number | null {
  let best: number | null = null;
  let approche = Infinity;
  for (let i = 0; i < versants.length; i++) {
    const a = d.aller_m[i];
    if (a === null || d.approcheParCol[i]) continue;
    if (a < approche) {
      approche = a;
      best = a + 2 * versants[i].longueur_m + (d.retour_m[i] ?? a);
    }
  }
  return best;
}

/** Un départ est mis en avant si un de ses choix possibles tombe à ± 10 % de la distance voulue. */
export function misEnAvant(d: Depart, versants: VersantChoix[], cible_m: number): boolean {
  return tousLesChoix(d, versants, cible_m).some(
    (c) => !c.raison && Math.abs(c.distance_m - cible_m) <= TOLERANCE_MISE_EN_AVANT * cible_m
  );
}

/** Ligne de résumé sous le curseur (§ 3.1). */
export function resume(departs: Depart[], versants: VersantChoix[], cible_m: number): string {
  const km = Math.round(cible_m / 1000);
  const n = departs.filter((d) => misEnAvant(d, versants, cible_m)).length;
  if (n) return `${n} départ${n > 1 ? 's' : ''} à ± 10 % de ${km} km`;
  const dists = departs.flatMap((d) => tousLesChoix(d, versants, cible_m).filter((c) => !c.raison || c.raison === RAISON_TROP_LONG).map((c) => c.distance_m));
  const bas = dists.filter((x) => x < cible_m).sort((a, b) => b - a)[0];
  const haut = dists.filter((x) => x > cible_m).sort((a, b) => a - b)[0];
  const proches = [bas, haut].filter((x): x is number => x !== undefined).map((x) => `${Math.round(x / 1000)} km`);
  if (!proches.length) return `Aucun départ à ± 10 % de ${km} km`;
  return `Aucun départ à ± 10 % de ${km} km : ${proches.length > 1 ? 'les plus proches sont à' : 'le plus proche est à'} ${proches.join(' et ')}`;
}

// --- Matrice de distances par la route (OSRM « table »), avec un itinéraire par paire en secours

export type ProfilRoute = 'velo' | 'voiture';
const SERVEUR_ROUTES = 'https://routing.openstreetmap.de';
const serveur = (p: ProfilRoute) => `${SERVEUR_ROUTES}/${p === 'velo' ? 'routed-bike' : 'routed-car'}`;
const coord = (p: LatLng) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;

export async function matriceDistances(
  points: LatLng[],
  profil: ProfilRoute = 'velo',
  fetchFn: typeof fetch = fetch,
  entetes: Record<string, string> = {}
): Promise<(number | null)[][]> {
  const url = `${serveur(profil)}/table/v1/driving/${points.map(coord).join(';')}?annotations=distance`;
  const rep = await fetchFn(url, { headers: entetes });
  if (!rep.ok) throw new Error(`Distances indisponibles (${rep.status})`);
  const json = (await rep.json()) as { code?: string; distances?: (number | null)[][] };
  if (json.code !== 'Ok' || !json.distances) throw new Error('Distances indisponibles');
  return json.distances;
}

/** Distances utiles à un seul départ (départ ↔ pieds, départ ↔ col), par la matrice ou paire par paire. */
export async function calculerDepart(
  nom: string,
  lieu: LatLng,
  sommet: LatLng,
  pieds: LatLng[],
  fetchFn: typeof fetch = fetch
): Promise<Depart> {
  const points = [lieu, sommet, ...pieds];
  let m: (number | null)[][];
  try {
    m = await matriceDistances(points, 'velo', fetchFn);
  } catch {
    // Secours : un itinéraire par paire utile.
    const n = points.length;
    m = Array.from({ length: n }, () => Array<number | null>(n).fill(null));
    const paire = async (i: number, j: number) => {
      const url = `${serveur('velo')}/route/v1/driving/${coord(points[i])};${coord(points[j])}?overview=false`;
      try {
        const rep = await fetchFn(url);
        const json = rep.ok ? ((await rep.json()) as { routes?: { distance: number }[] }) : null;
        m[i][j] = json?.routes?.[0]?.distance ?? null;
      } catch {
        m[i][j] = null;
      }
    };
    const paires: [number, number][] = [[0, 1], [1, 0]];
    for (let k = 2; k < n; k++) paires.push([0, k], [k, 0], [1, k], [k, 1]);
    for (const [i, j] of paires) await paire(i, j);
  }
  return departDeMatrice(nom, lieu, m, 0, 1, pieds.map((_, k) => k + 2));
}
