// Altitudes déjà connues (spec 0.5, R5) : profils des cols de la bibliothèque et altitudes déjà obtenues,
// gardées sur la tablette, pour éviter de les redemander à Open-Meteo.

import { distance, type LatLng } from './geo';

export const RAYON_CACHE_M = 25; // une altitude connue à moins de 25 m sert telle quelle (relief source à 90 m)
export const RAYON_PROFIL_M = 40; // un point à moins de 40 m de la montée d'un col prend l'altitude de son profil
export const CACHE_MAX = 40_000;
const CLE = 'velo.altitudes.v1';

const cellule = (p: LatLng) => `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`;
const voisines = (p: LatLng) => {
  const res: string[] = [];
  for (const a of [-0.001, 0, 0.001]) for (const b of [-0.001, 0, 0.001]) res.push(cellule({ lat: p.lat + a, lng: p.lng + b }));
  return res;
};

/** Altitudes obtenues, rangées par case d'environ 100 m : [lat, lng, altitude]. */
export class CacheAltitudes {
  private cases: Record<string, [number, number, number][]>;
  private n: number;

  constructor(private stockage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage) {
    try {
      this.cases = JSON.parse(this.stockage?.getItem(CLE) ?? '{}') ?? {};
    } catch {
      this.cases = {};
    }
    this.n = Object.values(this.cases).reduce((s, l) => s + l.length, 0);
  }

  chercher(p: LatLng): number | null {
    let meilleur: number | null = null;
    let dMin = RAYON_CACHE_M;
    for (const c of voisines(p)) {
      for (const [lat, lng, alt] of this.cases[c] ?? []) {
        const d = distance(p, { lat, lng });
        if (d <= dMin) {
          dMin = d;
          meilleur = alt;
        }
      }
    }
    return meilleur;
  }

  ajouter(points: LatLng[], altitudes: number[]): void {
    points.forEach((p, i) => {
      const c = cellule(p);
      (this.cases[c] ??= []).push([+p.lat.toFixed(5), +p.lng.toFixed(5), Math.round(altitudes[i] * 10) / 10]);
      this.n++;
    });
    if (this.n > CACHE_MAX) {
      // Trop plein : on garde la seconde moitié des cases (les plus récentes, dans l'ordre d'ajout).
      const cles = Object.keys(this.cases);
      for (const c of cles.slice(0, Math.floor(cles.length / 2))) delete this.cases[c];
      this.n = Object.values(this.cases).reduce((s, l) => s + l.length, 0);
    }
    try {
      this.stockage?.setItem(CLE, JSON.stringify(this.cases));
    } catch {
      /* stockage plein : tant pis, on recalculera */
    }
  }
}

/** Profil connu : la montée d'un col de la bibliothèque (trace et altitudes tous les `pas_m` mètres). */
export interface ProfilConnu {
  trace: LatLng[];
  altitudes: number[];
  pas_m: number;
}

/** Altitude d'un point d'après un profil connu, s'il est sur la montée (à moins de 40 m de sa trace). */
export function altitudeSurProfil(p: LatLng, profil: ProfilConnu): number | null {
  let iMin = -1;
  let dMin = RAYON_PROFIL_M;
  for (let i = 0; i < profil.trace.length; i++) {
    const q = profil.trace[i];
    if (Math.abs(q.lat - p.lat) > 0.001 || Math.abs(q.lng - p.lng) > 0.0015) continue;
    const d = distance(p, q);
    if (d < dMin) {
      dMin = d;
      iMin = i;
    }
  }
  if (iMin < 0) return null;
  let le_long = 0;
  for (let i = 1; i <= iMin; i++) le_long += distance(profil.trace[i - 1], profil.trace[i]);
  const x = le_long / profil.pas_m;
  const k = Math.min(profil.altitudes.length - 1, Math.floor(x));
  if (k >= profil.altitudes.length - 1) return profil.altitudes[profil.altitudes.length - 1];
  return profil.altitudes[k] + (profil.altitudes[k + 1] - profil.altitudes[k]) * (x - k);
}
