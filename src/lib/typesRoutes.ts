// Types de routes d'un itinéraire de balade (spec 0.8, § 7.1), d'après OpenStreetMap (Overpass) :
// grandes routes en gris, petites routes en vert, chemins et pistes VTT en pointillé marron.

import { distance, reechantillonner, type LatLng } from './geo';
import { overpass } from './recherche';

export type TypeRoute = 'grande' | 'petite' | 'chemin';

export const COULEURS_ROUTES: Record<TypeRoute, string> = { grande: '#9aa6b2', petite: '#3fa564', chemin: '#9b6a3c' };
export const NOMS_ROUTES: Record<TypeRoute, string> = { grande: 'grandes routes', petite: 'petites routes', chemin: 'chemins' };

const GRANDES = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link']);
const CHEMINS = new Set(['track', 'path', 'bridleway', 'footway', 'steps', 'pedestrian']);

export function classer(tags: Record<string, string> | undefined): TypeRoute {
  const h = tags?.highway ?? '';
  if (GRANDES.has(h)) return 'grande';
  if (CHEMINS.has(h)) return 'chemin';
  // Piste cyclable non revêtue : un chemin aussi.
  if (h === 'cycleway' && tags?.surface && !/asphalt|paved|concrete/.test(tags.surface)) return 'chemin';
  return 'petite';
}

export interface Troncon {
  type: TypeRoute;
  points: LatLng[];
}
export interface TypesDeRoutes {
  troncons: Troncon[];
  metres: Record<TypeRoute, number>;
}

interface Voie {
  type: TypeRoute;
  geometrie: LatLng[];
}

/** Distance (m, approchée) d'un point à un segment. */
function distanceSegment(p: LatLng, a: LatLng, b: LatLng): number {
  const kx = 111_320 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 110_540;
  const ax = (a.lng - p.lng) * kx;
  const ay = (a.lat - p.lat) * ky;
  const bx = (b.lng - p.lng) * kx;
  const by = (b.lat - p.lat) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Type de chaque point (la voie la plus proche, à moins de 25 m), regroupé en tronçons. */
export function associer(points: LatLng[], voies: Voie[]): (TypeRoute | null)[] {
  // Grille de 0,005° pour ne comparer que les voies voisines.
  const PAS = 0.005;
  const grille = new Map<string, { a: LatLng; b: LatLng; type: TypeRoute }[]>();
  const cle = (lat: number, lng: number) => `${Math.floor(lat / PAS)},${Math.floor(lng / PAS)}`;
  for (const v of voies) {
    for (let i = 1; i < v.geometrie.length; i++) {
      const a = v.geometrie[i - 1];
      const b = v.geometrie[i];
      const cles = new Set([cle(a.lat, a.lng), cle(b.lat, b.lng), cle((a.lat + b.lat) / 2, (a.lng + b.lng) / 2)]);
      for (const k of cles) {
        const l = grille.get(k) ?? [];
        l.push({ a, b, type: v.type });
        grille.set(k, l);
      }
    }
  }
  return points.map((p) => {
    let meilleur: TypeRoute | null = null;
    let dMin = 25;
    const gi = Math.floor(p.lat / PAS);
    const gj = Math.floor(p.lng / PAS);
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        for (const s of grille.get(`${gi + di},${gj + dj}`) ?? []) {
          const d = distanceSegment(p, s.a, s.b);
          if (d < dMin) {
            dMin = d;
            meilleur = s.type;
          }
        }
      }
    }
    return meilleur;
  });
}

/** Regroupe les points consécutifs de même type ; un point sans voie prend le type de son voisin. */
export function regrouper(points: LatLng[], types: (TypeRoute | null)[]): TypesDeRoutes {
  const remplis = [...types];
  for (let i = 1; i < remplis.length; i++) if (!remplis[i]) remplis[i] = remplis[i - 1];
  for (let i = remplis.length - 2; i >= 0; i--) if (!remplis[i]) remplis[i] = remplis[i + 1];
  const metres: Record<TypeRoute, number> = { grande: 0, petite: 0, chemin: 0 };
  const troncons: Troncon[] = [];
  for (let i = 0; i < points.length; i++) {
    const t = remplis[i] ?? 'petite';
    const dernier = troncons[troncons.length - 1];
    if (i > 0) metres[t] += distance(points[i - 1], points[i]);
    if (dernier && dernier.type === t) dernier.points.push(points[i]);
    else {
      // Le tronçon suivant part du dernier point du précédent : pas de trou dans le tracé.
      troncons.push({ type: t, points: dernier ? [points[i - 1], points[i]] : [points[i]] });
    }
  }
  return { troncons, metres };
}

/** Interroge OpenStreetMap pour les voies le long du tracé. null si aucun serveur ne répond. */
export async function typesDeRoutes(trace: LatLng[], fetchFn: typeof fetch = fetch): Promise<TypesDeRoutes | null> {
  if (trace.length < 2) return null;
  const echantillons = reechantillonner(trace, 30).map((e) => e.p);
  const ligne = reechantillonner(trace, 150)
    .map((e) => `${e.p.lat.toFixed(5)},${e.p.lng.toFixed(5)}`)
    .join(',');
  const requete = `[out:json][timeout:25];way[highway](around:30,${ligne});out tags geom;`;
  let elements: unknown[];
  try {
    elements = await overpass(requete, fetchFn);
  } catch {
    return null;
  }
  const voies: Voie[] = (elements as { tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }[])
    .filter((e) => e.geometry?.length)
    .map((e) => ({ type: classer(e.tags), geometrie: e.geometry!.map((g) => ({ lat: g.lat, lng: g.lon })) }));
  if (!voies.length) return null;
  return regrouper(echantillons, associer(echantillons, voies));
}
