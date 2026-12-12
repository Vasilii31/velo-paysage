// Préparation d'un parcours : trace vélo, altitudes, pentes, panoramas Street View.
// Faite une seule fois par parcours, puis gardée sur l'appareil.

import type { EntreeCatalogue } from '../data/catalogue';
import { denivelePositif, lisser, pentes, reechantillonner, type LatLng } from './geo';
import type { Parcours, PointParcours } from './parcours';

export const PAS_M = 10; // un point tous les 10 m
export const LISSAGE_M = 80; // lissage du profil sur 80 m

export type Progression = (etape: string, fait: number, total: number) => void;

// --- Étapes réseau ----------------------------------------------------------

/** Itinéraire vélo via le serveur OSRM « vélo » de la communauté OpenStreetMap (gratuit, usage modéré). */
export async function calculerTrace(passages: LatLng[]): Promise<LatLng[]> {
  const coords = passages.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const url = `https://routing.openstreetmap.de/routed-bike/route/v1/driving/${coords}?overview=full&geometries=geojson`;
  const rep = await fetch(url);
  if (!rep.ok) throw new Error(`Calcul d'itinéraire impossible (${rep.status})`);
  const json = await rep.json();
  const ligne: [number, number][] | undefined = json?.routes?.[0]?.geometry?.coordinates;
  if (!ligne?.length) throw new Error("Aucun itinéraire vélo trouvé entre ces points");
  return ligne.map(([lng, lat]) => ({ lat, lng }));
}

/** Altitudes via Open-Meteo (Copernicus DEM 90 m, monde entier), par lots de 100 points. */
export async function obtenirAltitudes(points: LatLng[], progres?: Progression): Promise<number[]> {
  const altitudes: number[] = [];
  for (let i = 0; i < points.length; i += 100) {
    const lot = points.slice(i, i + 100);
    const lat = lot.map((p) => p.lat.toFixed(5)).join(',');
    const lng = lot.map((p) => p.lng.toFixed(5)).join(',');
    const rep = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lng}`);
    if (!rep.ok) throw new Error(`Altitudes indisponibles (${rep.status})`);
    const json = await rep.json();
    altitudes.push(...(json.elevation as number[]));
    progres?.('Altitudes', Math.min(points.length, i + 100), points.length);
  }
  return altitudes;
}

/**
 * Panorama Street View le plus proche de chaque point, via l'API de métadonnées
 * (gratuite, sans quota selon la documentation Google).
 */
export async function trouverPanoramas(
  points: LatLng[],
  cle: string,
  progres?: Progression,
  parallele = 8
): Promise<(string | null)[]> {
  const resultats: (string | null)[] = new Array(points.length).fill(null);
  let suivant = 0;
  let faits = 0;
  async function ouvrier() {
    while (suivant < points.length) {
      const i = suivant++;
      const p = points[i];
      const url =
        `https://maps.googleapis.com/maps/api/streetview/metadata?location=${p.lat},${p.lng}` +
        `&radius=25&source=outdoor&key=${encodeURIComponent(cle)}`;
      try {
        const json = await (await fetch(url)).json();
        if (json.status === 'OK') resultats[i] = json.pano_id as string;
        else if (json.status === 'REQUEST_DENIED') throw new Error(`Clé Google refusée : ${json.error_message ?? ''}`);
      } catch (e) {
        if (e instanceof Error && e.message.startsWith('Clé Google')) throw e;
      }
      faits++;
      if (faits % 20 === 0 || faits === points.length) progres?.('Panoramas Street View', faits, points.length);
    }
  }
  await Promise.all(Array.from({ length: parallele }, ouvrier));
  return resultats;
}

// --- Assemblage (pur, testé) ----------------------------------------------------

export function construireParcours(
  entree: Pick<EntreeCatalogue, 'id' | 'nom'>,
  echantillons: { d: number; p: LatLng }[],
  altitudesBrutes: number[],
  panos: (string | null)[]
): Parcours {
  const distances = echantillons.map((e) => e.d);
  const alt = lisser(altitudesBrutes, PAS_M, LISSAGE_M);
  const pente = pentes(alt, distances);
  const points: PointParcours[] = echantillons.map((e, i) => ({
    d: Math.round(e.d * 10) / 10,
    lat: Math.round(e.p.lat * 1e6) / 1e6,
    lng: Math.round(e.p.lng * 1e6) / 1e6,
    alt: Math.round(alt[i] * 10) / 10,
    pente: Math.round(pente[i] * 10) / 10,
    pano: panos[i] ?? null
  }));
  return {
    id: entree.id,
    nom: entree.nom,
    longueur_m: Math.round(distances[distances.length - 1] ?? 0),
    denivele_positif_m: Math.round(denivelePositif(alt)),
    prepare_le: new Date().toISOString(),
    points
  };
}

/** Tronçons sans panorama de plus de `seuil` mètres (pour signaler les trous de couverture). */
export function trousDeCouverture(p: Parcours, seuil = 50): { de: number; a: number }[] {
  const trous: { de: number; a: number }[] = [];
  let debut: number | null = null;
  for (const pt of p.points) {
    if (!pt.pano && debut === null) debut = pt.d;
    if (pt.pano && debut !== null) {
      if (pt.d - debut >= seuil) trous.push({ de: debut, a: pt.d });
      debut = null;
    }
  }
  const fin = p.points[p.points.length - 1];
  if (debut !== null && fin && fin.d - debut >= seuil) trous.push({ de: debut, a: fin.d });
  return trous;
}

export async function preparerParcours(
  entree: EntreeCatalogue,
  cle: string,
  progres?: Progression
): Promise<Parcours> {
  progres?.('Itinéraire vélo', 0, 1);
  const trace = await calculerTrace(entree.passages);
  const echantillons = reechantillonner(trace, PAS_M);
  const pts = echantillons.map((e) => e.p);
  const altitudes = await obtenirAltitudes(pts, progres);
  const panos = await trouverPanoramas(pts, cle, progres);
  return construireParcours(entree, echantillons, altitudes, panos);
}
