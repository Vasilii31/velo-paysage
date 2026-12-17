// Bibliothèque de cols (spec 0.4, § 2) : format des fichiers, difficulté, analyse d'une montée.
// Ce module sert à l'app et au script de construction (outils/bibliotheque).

import { distance, lisser, type LatLng } from './geo';
import type { DepartCompact } from './departs';

export const VERSION_BIBLIOTHEQUE = 3; // 0.7 : tuiles allégées (tracés simplifiés, sans départs), tracés complets à part
export const TOLERANCE_TRACE_CARTE_M = 15;
export const LONGUEUR_MIN_M = 3000;
export const DENIVELE_MIN_BIBLIO_M = 150;
export const COUVERTURE_MIN = 0.95;
export const PAS_CONTROLE_SV_M = 200;
export const TAILLE_TUILE = 1; // degrés

/** Un col dans l'index : [id, nom, lat, lng, altitude, pays, difficulté max (FIETS), nombre de versants, plus long versant (m)]. */
export type LigneIndex = [string, string, number, number, number, string, number, number, number?];

export interface IndexBibliotheque {
  version: number;
  genere_le: string;
  pays: string[]; // pays déjà construits
  cols: LigneIndex[];
}

export interface ColBiblio {
  id: string;
  nom: string;
  lat: number;
  lng: number;
  alt: number;
  pays: string;
  difficulte: number;
  versants: number;
  longueur_max_m: number; // 0 si inconnue
}

export interface VersantBiblio {
  depart: string; // lieu habité le plus proche du pied
  pied: LatLng;
  alt_pied: number;
  longueur_m: number;
  denivele_m: number;
  pente_moyenne: number; // %
  pente_max: number; // % tenu sur 800 m
  fiets: number;
  trace: string; // polyligne encodée (Google), du pied au sommet, un point tous les 50 m environ
  profil: number[]; // altitudes tous les 200 m, du pied au sommet
  couverture: number | null; // part couverte par Street View (null : pas contrôlée)
}

/**
 * Un col dans une tuile : ses versants (spec 0.6, § 2.1). Depuis la 0.7, le tracé d'un versant y est
 * simplifié pour la carte ; le tracé complet est dans versants/<id>.json, et les départs ne sont plus livrés.
 */
export interface EntreeTuile {
  v: VersantBiblio[];
  d?: DepartCompact[];
}

/** Tuile : chaque col dont le sommet est dans la tuile (avant la 0.6 : la liste de ses versants seule). */
export type TuileBibliotheque = Record<string, EntreeTuile | VersantBiblio[]>;

export const entreeTuile = (e: EntreeTuile | VersantBiblio[] | undefined): EntreeTuile =>
  !e ? { v: [] } : Array.isArray(e) ? { v: e } : e;

export const ligneVersCol = (l: LigneIndex): ColBiblio => ({
  id: l[0],
  nom: l[1],
  lat: l[2],
  lng: l[3],
  alt: l[4],
  pays: l[5],
  difficulte: l[6],
  versants: l[7],
  longueur_max_m: l[8] ?? 0
});

export const cleTuile = (p: LatLng) =>
  `${Math.floor(p.lat / TAILLE_TUILE) * TAILLE_TUILE}_${Math.floor(p.lng / TAILLE_TUILE) * TAILLE_TUILE}`;

// --- Difficulté : indice FIETS (Fietsersbond) ----------------------------------

/** FIETS = D² / (L × 10) + max(0, A − 1000) / 1000, D dénivelé (m), L longueur (m), A altitude du sommet (m). */
export function fiets(denivele_m: number, longueur_m: number, altSommet: number): number {
  if (longueur_m <= 0) return 0;
  const v = (denivele_m * denivele_m) / (longueur_m * 10) + Math.max(0, altSommet - 1000) / 1000;
  return Math.round(v * 10) / 10;
}

export type ClasseDifficulte = 'Facile' | 'Moyen' | 'Difficile' | 'Très difficile';
export function classeDifficulte(f: number): ClasseDifficulte {
  if (f < 2) return 'Facile';
  if (f < 4) return 'Moyen';
  if (f < 7) return 'Difficile';
  return 'Très difficile';
}
export const COULEURS_DIFFICULTE: Record<ClasseDifficulte, string> = {
  Facile: '#3fa564',
  Moyen: '#e0b020',
  Difficile: '#e07020',
  'Très difficile': '#c8323c'
};

// --- Polyligne encodée (algorithme Google, précision 1e-5) ----------------------

export function encoderPolyligne(points: LatLng[]): string {
  let res = '';
  let pLat = 0;
  let pLng = 0;
  const enc = (v: number) => {
    let x = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (x >= 0x20) {
      s += String.fromCharCode((0x20 | (x & 0x1f)) + 63);
      x >>= 5;
    }
    return s + String.fromCharCode(x + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5);
    const lng = Math.round(p.lng * 1e5);
    res += enc(lat - pLat) + enc(lng - pLng);
    pLat = lat;
    pLng = lng;
  }
  return res;
}

export function decoderPolyligne(s: string): LatLng[] {
  const res: LatLng[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const dec = () => {
    let r = 0;
    let dec = 0;
    let b: number;
    do {
      b = s.charCodeAt(i++) - 63;
      r |= (b & 0x1f) << dec;
      dec += 5;
    } while (b >= 0x20);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < s.length) {
    lat += dec();
    lng += dec();
    res.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return res;
}

/**
 * Tracé simplifié pour la carte (Douglas-Peucker) : on garde les points qui s'écartent de plus de
 * `tolerance_m` de la ligne simplifiée (spec 0.7, § 5.1). Le premier et le dernier point restent.
 */
export function simplifierTrace(points: LatLng[], tolerance_m = TOLERANCE_TRACE_CARTE_M): LatLng[] {
  if (points.length <= 2) return points.slice();
  const lat0 = (points[0].lat * Math.PI) / 180;
  const kx = 111320 * Math.cos(lat0);
  const ky = 110540;
  const xy = points.map((p) => [p.lng * kx, p.lat * ky]);
  const garde = new Uint8Array(points.length);
  garde[0] = garde[points.length - 1] = 1;
  const pile: [number, number][] = [[0, points.length - 1]];
  while (pile.length) {
    const [a, b] = pile.pop()!;
    const [ax, ay] = xy[a];
    const [bx, by] = xy[b];
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    let max = -1;
    let k = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i];
      let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = ax + t * dx - px;
      const ey = ay + t * dy - py;
      const d = ex * ex + ey * ey;
      if (d > max) {
        max = d;
        k = i;
      }
    }
    if (k >= 0 && max > tolerance_m * tolerance_m) {
      garde[k] = 1;
      pile.push([a, k], [k, b]);
    }
  }
  return points.filter((_, i) => garde[i]);
}

// --- Analyse d'une montée ------------------------------------------------------

export interface Analyse {
  debut: number; // indice du pied dans les échantillons
  longueur_m: number;
  denivele_m: number;
  pente_moyenne: number;
  pente_max: number;
}

/**
 * Sur un itinéraire qui finit au sommet (échantillons réguliers, `pas` mètres), trouve le pied :
 * le point le plus bas de l'itinéraire avant le sommet. Altitudes lissées sur 200 m.
 */
export function analyserMontee(altitudes: number[], pas: number): Analyse {
  const alt = lisser(altitudes, pas, 200);
  let debut = 0;
  for (let i = 1; i < alt.length; i++) if (alt[i] <= alt[debut]) debut = i;
  // Le dernier point le plus bas avant le sommet (en cas d'égalité, le plus proche du sommet).
  const fin = alt.length - 1;
  const longueur = (fin - debut) * pas;
  let denivele = 0;
  for (let i = debut + 1; i <= fin; i++) denivele += Math.max(0, alt[i] - alt[i - 1]);
  const n = Math.max(1, Math.round(800 / pas));
  let max = 0;
  for (let i = debut; i + n <= fin; i++) max = Math.max(max, ((alt[i + n] - alt[i]) / (n * pas)) * 100);
  if (fin - debut < n && longueur > 0) max = ((alt[fin] - alt[debut]) / longueur) * 100;
  return {
    debut,
    longueur_m: Math.round(longueur),
    denivele_m: Math.round(denivele),
    pente_moyenne: longueur > 0 ? Math.round(((alt[fin] - alt[debut]) / longueur) * 1000) / 10 : 0,
    pente_max: Math.round(Math.min(PENTE_MAX_PLAUSIBLE, max) * 10) / 10
  };
}

/** Au-delà, c'est presque toujours un défaut du relief (pont, tunnel, falaise). */
export const PENTE_MAX_PLAUSIBLE = 15;

export const garderVersant = (a: Pick<Analyse, 'longueur_m' | 'denivele_m'>) =>
  a.longueur_m >= LONGUEUR_MIN_M && a.denivele_m >= DENIVELE_MIN_BIBLIO_M;

/** Lieu habité le plus proche d'un point, parmi une liste. */
export function plusProche<T extends LatLng>(p: LatLng, lieux: T[]): T | null {
  let best: T | null = null;
  let dmin = Infinity;
  for (const l of lieux) {
    const d = distance(p, l);
    if (d < dmin) {
      dmin = d;
      best = l;
    }
  }
  return best;
}

/**
 * Début de la vraie pente (spec 0.6, R4 de la 0.5) : on saute le fond de vallée presque plat avant la montée,
 * tant que les 2 km suivants montent de moins de 3 %. `alt` : altitudes espacées de `pas` mètres.
 */
export const PENTE_DEBUT_MIN = 0.03;
export function debutDeLaPente(alt: number[], pas: number, fenetre_m = 2000): number {
  const n = Math.max(1, Math.round(fenetre_m / pas));
  for (let i = 0; i + n < alt.length; i++) if ((alt[i + n] - alt[i]) / (n * pas) >= PENTE_DEBUT_MIN) return i;
  return 0;
}

/** Versant raccourci à son début de pente (profil tous les 200 m, trace tous les 50 m environ). */
/**
 * Vrai pied (0.8, défaut 1) : le premier point d'où la route monte franchement, c'est-à-dire au moins
 * 4 % de moyenne sur les 3 km suivants et 3 % sur le kilomètre suivant. Tout ce qui précède est
 * l'approche par la vallée. Un replat plus haut (lac, plateau) ne coupe pas la montée.
 */
export const PENTE_PIED_3KM = 0.04;
export const PENTE_PIED_1KM = 0.03;
export function piedReel(alt: number[], pas: number): number {
  const n1 = Math.max(1, Math.round(1000 / pas));
  const n3 = Math.max(1, Math.round(3000 / pas));
  for (let i = 0; i + n3 < alt.length; i++) {
    if ((alt[i + n3] - alt[i]) / (n3 * pas) >= PENTE_PIED_3KM && (alt[i + n1] - alt[i]) / (n1 * pas) >= PENTE_PIED_1KM) return i;
  }
  return debutDeLaPente(alt, pas);
}

/** Approche douce : le plus long début de versant qui monte en moyenne de moins de 2,5 %
 *  et ne contient aucun kilomètre à 5 % ou plus (vallée qu'on peut retirer sans perdre de vraie montée). */
export const PENTE_APPROCHE_MAX = 0.025;
export const PENTE_KM_INTERDIT = 0.05;
export function finApprocheDouce(alt: number[], pas: number): number {
  const n1 = Math.max(1, Math.round(1000 / pas));
  let fin = 0;
  for (let i = 1; i < alt.length; i++) {
    if (i >= n1 && (alt[i] - alt[i - n1]) / (n1 * pas) >= PENTE_KM_INTERDIT) break;
    if ((alt[i] - alt[0]) / (i * pas) < PENTE_APPROCHE_MAX) fin = i;
  }
  return fin;
}

/** Détour par une bosse : en remontant depuis le sommet, chaque creux après lequel la route
 *  remontait d'au moins 40 m est un pied possible. On coupe au creux le plus haut dont la partie
 *  d'avant ne monte, en net, que de moins de 2,5 % (un détour, pas une vraie montée comme le Télégraphe). */
export const REMONTEE_CREUX_M = 40;
export function dernierCreuxInutile(alt: number[], pas: number): number {
  let iMin = alt.length - 1;
  for (let i = alt.length - 2; i >= 0; i--) {
    if (alt[i] < alt[iMin]) iMin = i;
    else if (alt[i] - alt[iMin] >= REMONTEE_CREUX_M) {
      if (iMin > 0 && (alt[iMin] - alt[0]) / (iMin * pas) < PENTE_APPROCHE_MAX) return iMin;
      // creux d'une vraie montée : on continue à chercher plus bas
      iMin = i;
    }
  }
  return 0;
}

export function piedDuVersant(alt: number[], pas: number): number {
  const k1 = dernierCreuxInutile(alt, pas);
  const reste = alt.slice(k1);
  return k1 + Math.max(debutDeLaPente(reste, pas), piedReel(reste, pas), finApprocheDouce(reste, pas));
}

/** Un versant qui passe plus haut que le col (de plus de 30 m) n'est pas une montée de ce col :
 *  on y arrive en descendant. Après la coupe du pied, un tel versant est retiré. */
export const DEPASSEMENT_COL_MAX_M = 60;
export function versantPassePlusHaut(v: VersantBiblio): boolean {
  let max = -Infinity;
  for (const a of v.profil) max = Math.max(max, a);
  return max - v.profil[v.profil.length - 1] > DEPASSEMENT_COL_MAX_M;
}

export function versantSansFondDeVallee(v: VersantBiblio, altSommet: number): VersantBiblio {
  const pasProfil = v.profil.length > 1 ? v.longueur_m / (v.profil.length - 1) : 200;
  const k = Math.min(v.profil.length - 2, piedDuVersant(v.profil, pasProfil));
  if (k * pasProfil < 1000) return v; // moins de 1 km de plat : on garde le versant tel quel
  const trace = decoderPolyligne(v.trace);
  const j = Math.min(trace.length - 2, Math.round((k * pasProfil) / 50));
  const profil = v.profil.slice(k);
  const longueur_m = Math.round(v.longueur_m - k * pasProfil);
  let denivele_m = 0;
  for (let i = 1; i < profil.length; i++) denivele_m += Math.max(0, profil[i] - profil[i - 1]);
  denivele_m = Math.round(Math.max(denivele_m, profil[profil.length - 1] - profil[0]));
  if (!garderVersant({ longueur_m, denivele_m })) return v; // ce qui resterait est trop court
  const pied = trace[j];
  return {
    ...v,
    pied: { lat: +pied.lat.toFixed(5), lng: +pied.lng.toFixed(5) },
    alt_pied: profil[0],
    longueur_m,
    denivele_m,
    pente_moyenne: Math.round(((profil[profil.length - 1] - profil[0]) / longueur_m) * 1000) / 10,
    fiets: fiets(denivele_m, longueur_m, altSommet),
    trace: encoderPolyligne(trace.slice(j)),
    profil
  };
}
