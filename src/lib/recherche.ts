// Recherche de lieux et de cols dans OpenStreetMap (Nominatim, Overpass), et calcul des versants.
// Services gratuits : on reste sobre (une recherche à la fois, Nominatim au plus une requête par seconde).

import { cap, distance, reechantillonner, type LatLng } from './geo';
import { altitudesDe, calculerTrace, type Progression } from './preparation';

const NOMINATIM = 'https://nominatim.openstreetmap.org';
// Serveurs Overpass publics, essayés l'un après l'autre (le premier est souvent saturé).
export const SERVEURS_OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];
const DELAI_OVERPASS_MS = 25_000;

export interface Lieu extends LatLng {
  nom: string;
  detail: string; // département, région, pays
  altitude?: number;
}

let derniereNominatim = 0;
async function nominatim(chemin: string): Promise<unknown> {
  const attente = derniereNominatim + 1100 - Date.now();
  if (attente > 0) await new Promise((r) => setTimeout(r, attente));
  derniereNominatim = Date.now();
  const rep = await fetch(`${NOMINATIM}${chemin}`, { headers: { 'Accept-Language': 'fr' } });
  if (!rep.ok) throw new Error(`Recherche impossible (${rep.status})`);
  return rep.json();
}

interface ResultatNominatim {
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
  category?: string;
  type?: string;
  extratags?: Record<string, string> | null;
  address?: Record<string, string>;
}

function detailAdresse(r: ResultatNominatim): string {
  const a = r.address ?? {};
  return [a.county ?? a.state_district, a.state, a.country].filter(Boolean).join(', ');
}

/** Recherche d'une ville ou d'un village par son nom. */
export async function chercherLieu(texte: string): Promise<Lieu[]> {
  const q = encodeURIComponent(texte.trim());
  if (!q) return [];
  const res = (await nominatim(
    `/search?q=${q}&format=jsonv2&limit=6&addressdetails=1`
  )) as ResultatNominatim[];
  return res.map((r) => ({
    lat: +r.lat,
    lng: +r.lon,
    nom: r.name || r.display_name.split(',')[0],
    detail: detailAdresse(r)
  }));
}

/** Est-ce un col ou un sommet (au sens d'OpenStreetMap) ? */
export function estUnCol(r: Pick<ResultatNominatim, 'category' | 'type'>): boolean {
  if (r.category === 'mountain_pass') return true;
  return r.category === 'natural' && ['peak', 'saddle', 'volcano', 'mountain_pass'].includes(r.type ?? '');
}

/** Recherche d'un col ou d'un sommet par son nom ; les plus hauts d'abord. */
export async function chercherCol(texte: string): Promise<Lieu[]> {
  const q = encodeURIComponent(texte.trim());
  if (!q) return [];
  const res = (await nominatim(
    `/search?q=${q}&format=jsonv2&limit=30&addressdetails=1&extratags=1`
  )) as ResultatNominatim[];
  return res
    .filter(estUnCol)
    .map((r) => ({
      lat: +r.lat,
      lng: +r.lon,
      nom: r.name || r.display_name.split(',')[0],
      detail: detailAdresse(r),
      altitude: r.extratags?.ele ? Math.round(parseFloat(r.extratags.ele)) : undefined
    }))
    .sort((a, b) => (b.altitude ?? 0) - (a.altitude ?? 0))
    .slice(0, 10);
}

export interface ElementOverpass {
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}

export const MESSAGE_SATURATION =
  'Les serveurs de cartes sont saturés. Réessaie dans une minute, ou tape un village de départ ci-dessous.';

/** Interroge les serveurs Overpass l'un après l'autre jusqu'à une réponse. */
export async function overpass(requete: string, fetchFn: typeof fetch = fetch): Promise<ElementOverpass[]> {
  for (const serveur of SERVEURS_OVERPASS) {
    const arret = new AbortController();
    const minuterie = setTimeout(() => arret.abort(), DELAI_OVERPASS_MS);
    try {
      const rep = await fetchFn(serveur, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(requete),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: arret.signal
      });
      if (!rep.ok) continue; // 429, 502, 503, 504… : serveur suivant
      const json = (await rep.json()) as { elements?: ElementOverpass[] };
      if (json.elements) return json.elements;
    } catch {
      /* délai dépassé ou réseau : serveur suivant */
    } finally {
      clearTimeout(minuterie);
    }
  }
  throw new Error('overpass');
}

/** Secours : villages et bourgs par Nominatim, dans un carré autour du point (moins complet). */
async function villagesParNominatim(centre: LatLng, rayonM: number): Promise<Lieu[]> {
  const dLat = rayonM / 111_000;
  const dLng = rayonM / (111_000 * Math.cos((centre.lat * Math.PI) / 180));
  const boite = [centre.lng - dLng, centre.lat + dLat, centre.lng + dLng, centre.lat - dLat].map((x) => x.toFixed(4)).join(',');
  const lieux: Lieu[] = [];
  for (const mot of ['village', 'town']) {
    const res = (await nominatim(
      `/search?q=${mot}&format=jsonv2&limit=50&bounded=1&viewbox=${boite}`
    )) as ResultatNominatim[];
    for (const r of res) {
      if (r.category === 'place' && ['village', 'town'].includes(r.type ?? '')) {
        lieux.push({ lat: +r.lat, lng: +r.lon, nom: r.name || r.display_name.split(',')[0], detail: '' });
      }
    }
  }
  return lieux;
}

/** Villages et bourgs dans un rayon donné autour d'un point (Overpass, sinon Nominatim). */
export async function villagesAutour(centre: LatLng, rayonM: number, fetchFn: typeof fetch = fetch): Promise<Lieu[]> {
  const requete = `[out:json][timeout:25];node["place"~"^(village|town)$"](around:${rayonM},${centre.lat},${centre.lng});out body 200;`;
  try {
    const elements = await overpass(requete, fetchFn);
    return elements
      .filter((e) => e.tags?.name)
      .map((e) => ({ lat: e.lat, lng: e.lon, nom: e.tags!['name:fr'] ?? e.tags!.name, detail: '' }));
  } catch {
    try {
      const lieux = await villagesParNominatim(centre, rayonM);
      if (lieux.length) return lieux;
    } catch {
      /* rien de plus à tenter */
    }
    throw new Error(MESSAGE_SATURATION);
  }
}

// --- Versants d'un col ----------------------------------------------------------

export interface Montee {
  depart: Lieu;
  sommet: Lieu;
  longueur_m: number;
  denivele_m: number;
  pente_moyenne: number; // en %
  trace: LatLng[];
  profil: { d: number; alt: number }[]; // altitudes estimées (tous les 400 m)
}

export const RAYON_VILLAGES_M = 30_000;
export const DENIVELE_MIN_M = 300;
export const LONGUEUR_MAX_M = 40_000;
export const SECTEURS = 8; // directions autour du col (45° chacune)
export const PAS_ESTIMATION_M = 400; // altitudes espacées pour estimer une montée

/**
 * Parmi des villages (avec leur altitude), garde le plus proche par direction autour du col,
 * au moins 300 m plus bas. Renvoie au plus `max` candidats, les plus proches d'abord.
 */
export function candidatsParDirection(sommet: Lieu, villages: Lieu[], max = 6, deniveleMin = DENIVELE_MIN_M): Lieu[] {
  const altSommet = sommet.altitude ?? -Infinity;
  const parSecteur = new Map<number, Lieu & { dist: number }>();
  for (const v of villages) {
    if (v.altitude === undefined || altSommet - v.altitude < deniveleMin) continue;
    const secteur = Math.floor(((cap(sommet, v) + 360 / SECTEURS / 2) % 360) / (360 / SECTEURS));
    const dist = distance(sommet, v);
    const actuel = parSecteur.get(secteur);
    if (!actuel || dist < actuel.dist) parSecteur.set(secteur, { ...v, dist });
  }
  return [...parSecteur.values()].sort((a, b) => a.dist - b.dist).slice(0, max);
}

/** Estime longueur, dénivelé et pente moyenne d'une trace, à partir d'altitudes espacées. */
export function estimerMontee(trace: LatLng[], altitudes: number[], echantillons: { d: number }[]) {
  const longueur = echantillons[echantillons.length - 1]?.d ?? 0;
  let denivele = 0;
  for (let i = 1; i < altitudes.length; i++) denivele += Math.max(0, altitudes[i] - altitudes[i - 1]);
  const gain = (altitudes[altitudes.length - 1] ?? 0) - (altitudes[0] ?? 0);
  return {
    longueur_m: Math.round(longueur),
    denivele_m: Math.round(denivele),
    pente_moyenne: longueur > 0 ? Math.round((gain / longueur) * 1000) / 10 : 0,
    trace,
    profil: echantillons.map((e, i) => ({ d: e.d, alt: altitudes[i] ?? 0 }))
  };
}

/** Deux montées qui finissent par la même route (même versant) ? On compare leur position à 3 km du sommet. */
export function memeVersant(a: LatLng[], b: LatLng[]): boolean {
  const pointA = pointAvantFin(a, 3000);
  const pointB = pointAvantFin(b, 3000);
  return distance(pointA, pointB) < 250;
}

function pointAvantFin(trace: LatLng[], m: number): LatLng {
  let reste = m;
  for (let i = trace.length - 1; i > 0; i--) {
    reste -= distance(trace[i], trace[i - 1]);
    if (reste <= 0) return trace[i - 1];
  }
  return trace[0];
}

/** Altitude d'un lieu (si OpenStreetMap ne la donne pas). */
async function avecAltitude(lieux: Lieu[]): Promise<Lieu[]> {
  const manquants = lieux.filter((l) => l.altitude === undefined);
  if (manquants.length) {
    const alt = await altitudesDe(manquants);
    manquants.forEach((l, i) => (l.altitude = Math.round(alt[i])));
  }
  return lieux;
}

/** Calcule la montée d'un village jusqu'au sommet. */
export async function calculerMontee(depart: Lieu, sommet: Lieu): Promise<Montee> {
  const trace = await calculerTrace([depart, sommet], 'velo');
  if (distance(trace[trace.length - 1], sommet) > 300) throw new Error('Pas de route jusqu’au sommet');
  const ech = reechantillonner(trace, PAS_ESTIMATION_M);
  const alt = await altitudesDe(ech.map((e) => e.p));
  return { depart, sommet, ...estimerMontee(trace, alt, ech) };
}

/** Propose 3 à 5 montées vers un col, depuis des villages au pied, dans des directions différentes. */
export async function proposerMontees(sommet: Lieu, progres?: Progression): Promise<Montee[]> {
  progres?.('Recherche des villages au pied', 0, 1);
  const [sommetAlt] = await avecAltitude([{ ...sommet }]);
  const villages = await avecAltitude(await villagesAutour(sommet, RAYON_VILLAGES_M));
  const candidats = candidatsParDirection(sommetAlt, villages);
  const montees: Montee[] = [];
  for (let i = 0; i < candidats.length && montees.length < 5; i++) {
    progres?.('Calcul des montées', i + 1, candidats.length);
    try {
      const m = await calculerMontee(candidats[i], sommetAlt);
      if (m.longueur_m > LONGUEUR_MAX_M || m.denivele_m < DENIVELE_MIN_M) continue;
      const doublon = montees.findIndex((x) => memeVersant(x.trace, m.trace));
      if (doublon >= 0) {
        if (m.denivele_m > montees[doublon].denivele_m) montees[doublon] = m; // le vrai pied est plus bas
        continue;
      }
      montees.push(m);
    } catch {
      /* village inaccessible à vélo : on passe */
    }
  }
  return montees.sort((a, b) => b.denivele_m - a.denivele_m);
}

// --- Balade : étapes ------------------------------------------------------------

/** Insère une étape là où elle allonge le moins le trajet (entre deux points existants). */
export function insererEtape(passages: LatLng[], x: LatLng): LatLng[] {
  if (passages.length < 2) return [...passages, x];
  let meilleur = 1;
  let cout = Infinity;
  for (let i = 0; i < passages.length - 1; i++) {
    const c = distance(passages[i], x) + distance(x, passages[i + 1]) - distance(passages[i], passages[i + 1]);
    if (c < cout) {
      cout = c;
      meilleur = i + 1;
    }
  }
  return [...passages.slice(0, meilleur), x, ...passages.slice(meilleur)];
}

/** Nom de la commune la plus proche d'un point (Nominatim, géocodage inverse). */
export async function nomDuLieu(p: LatLng): Promise<string> {
  const r = (await nominatim(
    `/reverse?lat=${p.lat}&lon=${p.lng}&format=jsonv2&zoom=10&addressdetails=1`
  )) as ResultatNominatim;
  const a = r.address ?? {};
  return a.village ?? a.town ?? a.city ?? a.municipality ?? r.name ?? 'Point choisi';
}

/**
 * Région d'un départ (spec 0.8, § 3.2) : le département en France, ailleurs la région, sinon le pays.
 * null si Nominatim ne répond pas.
 */
export async function regionDe(p: LatLng): Promise<string | null> {
  try {
    const r = (await nominatim(`/reverse?lat=${p.lat}&lon=${p.lng}&format=jsonv2&zoom=8&addressdetails=1`)) as ResultatNominatim;
    return regionDepuisAdresse(r.address ?? {});
  } catch {
    return null;
  }
}

export function regionDepuisAdresse(a: Record<string, string>): string | null {
  if (a.country_code === 'fr') return a.county ?? a.state_district ?? a.state ?? null;
  const zone = a.state ?? a.region ?? a.county;
  if (zone && a.country) return `${zone} (${a.country})`;
  return zone ?? a.country ?? null;
}
