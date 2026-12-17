// Préparation d'un parcours : trace, altitudes, pentes, panoramas Street View.
// Faite une seule fois par parcours, puis gardée sur l'appareil.

import { cap, corrigerRelief, denivelePositif, distance, reechantillonner, type LatLng } from './geo';
import { altitudeSurProfil, CacheAltitudes, type ProfilConnu } from './altitudes';
import { VERSION_PARCOURS, type Parcours, type PointParcours, type TypeParcours } from './parcours';

export const PAS_M = 10; // un point tous les 10 m
export const LISSAGE_M = 200; // lissage du profil sur 200 m (spec 0.2, Q6)
export const PENTE_MAX = 12; // pentes plafonnées à ±12 %
export const SEUIL_AVERTISSEMENT_RELIEF = 0.2; // plus de 20 % du parcours au plafond : profil douteux
export const SEUIL_VARIANTE = 0.05; // plus de 5 % sans photo : on essaie la variante par les routes
export const DISTANCE_MAX_PHOTO_M = 20; // photo trop loin du parcours : écartée
export const TROU_M = 100; // passages sans photo signalés à partir de 100 m

export type Progression = (etape: string, fait: number, total: number) => void;

/** Ce qu'il faut pour préparer un parcours : un nom et les points choisis. */
export interface Demande {
  id: string;
  nom: string;
  type: TypeParcours;
  sous_titre?: string;
  passages: LatLng[];
  /** Montées dont l'altitude est déjà connue (profil des cols de la bibliothèque, spec 0.5, R5). */
  profilsConnus?: ProfilConnu[];
}

// --- Étapes réseau ----------------------------------------------------------

export type ProfilItineraire = 'velo' | 'voiture';

/**
 * Itinéraire via les serveurs OSRM de la communauté OpenStreetMap (gratuits, usage modéré).
 * « voiture » sert de variante qui reste sur les routes (mieux photographiées par Google).
 */
export async function calculerTrace(passages: LatLng[], profil: ProfilItineraire = 'velo'): Promise<LatLng[]> {
  return (await calculerTraces(passages, profil, false))[0];
}

/** Comme calculerTrace, avec les itinéraires de rechange que propose le serveur (spec 0.5, R3). */
export async function calculerTraces(passages: LatLng[], profil: ProfilItineraire = 'velo', alternatives = true): Promise<LatLng[][]> {
  const coords = passages.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const serveur = profil === 'velo' ? 'routed-bike' : 'routed-car';
  const plus = alternatives && passages.length === 2 ? '&alternatives=3' : '';
  const url = `https://routing.openstreetmap.de/${serveur}/route/v1/driving/${coords}?overview=full&geometries=geojson${plus}`;
  const rep = await fetch(url);
  if (!rep.ok) throw new Error(`Calcul d'itinéraire impossible (${rep.status})`);
  const json = await rep.json();
  const routes = ((json?.routes ?? []) as { geometry?: { coordinates?: [number, number][] } }[])
    .map((r) => r.geometry?.coordinates ?? [])
    .filter((l) => l.length);
  if (!routes.length) throw new Error('Aucun itinéraire trouvé entre ces points');
  return routes.map((l) => l.map(([lng, lat]) => ({ lat, lng })));
}

export const PAS_ALTITUDE = 10; // une altitude tous les 10 points (100 m) : le relief source est à 90 m (spec 0.5, R5)

/** Indices des points dont on demande l'altitude : un sur `pas`, plus le dernier. */
export function indicesAltitude(n: number, pas = PAS_ALTITUDE): number[] {
  const idx: number[] = [];
  for (let i = 0; i < n; i += pas) idx.push(i);
  if (n > 0 && idx[idx.length - 1] !== n - 1) idx.push(n - 1);
  return idx;
}

/** Interpolation linéaire des altitudes connues (aux `indices`) sur les `n` points. */
export function interpolerAltitudes(n: number, indices: number[], valeurs: number[]): number[] {
  const res = new Array<number>(n);
  for (let k = 0; k < indices.length; k++) {
    const i0 = indices[k];
    res[i0] = valeurs[k];
    const i1 = indices[k + 1];
    if (i1 === undefined) break;
    for (let i = i0 + 1; i < i1; i++) {
      const t = (i - i0) / (i1 - i0);
      res[i] = valeurs[k] + t * (valeurs[k + 1] - valeurs[k]);
    }
  }
  return res;
}

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Altitudes brutes de points quelconques via Open-Meteo (Copernicus DEM 90 m), par lots de 100.
 * Le service gratuit compte chaque point comme un appel (600 par minute) : en cas de refus 429,
 * on patiente une minute puis on réessaie (3 fois au plus).
 */
export async function altitudesDe(points: LatLng[], progres?: Progression): Promise<number[]> {
  const valeurs: number[] = [];
  for (let i = 0; i < points.length; i += 100) {
    const lot = points.slice(i, i + 100);
    const lat = lot.map((p) => p.lat.toFixed(5)).join(',');
    const lng = lot.map((p) => p.lng.toFixed(5)).join(',');
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lng}`;
    let rep = await fetch(url);
    for (let essai = 1; rep.status === 429 && essai <= 3; essai++) {
      progres?.(`Altitudes : pause d'une minute (limite du service gratuit, essai ${essai}/3)`, 0, 1);
      await attendre(65_000);
      rep = await fetch(url);
    }
    if (!rep.ok) {
      throw new Error(
        rep.status === 429
          ? 'Altitudes indisponibles : limite du service gratuit atteinte, réessaie dans une heure'
          : `Altitudes indisponibles (${rep.status})`
      );
    }
    const json = await rep.json();
    valeurs.push(...(json.elevation as number[]));
    progres?.('Altitudes', Math.min(points.length, i + 100), points.length);
  }
  return valeurs;
}

/**
 * Altitudes de tous les points (espacés de 10 m) : une tous les 100 m, puis interpolées.
 * Chacune vient d'abord d'un profil connu (montée d'un col), puis des altitudes déjà obtenues
 * sur la tablette ; seules les autres sont demandées à Open-Meteo (spec 0.5, R5).
 */
export async function obtenirAltitudes(
  points: LatLng[],
  progres?: Progression,
  profils: ProfilConnu[] = [],
  cache: CacheAltitudes | null = new CacheAltitudes()
): Promise<number[]> {
  const indices = indicesAltitude(points.length);
  const valeurs: (number | null)[] = indices.map((k) => {
    for (const pr of profils) {
      const a = altitudeSurProfil(points[k], pr);
      if (a !== null) return a;
    }
    return cache?.chercher(points[k]) ?? null;
  });
  const manquants = indices.filter((_, j) => valeurs[j] === null).map((k) => points[k]);
  if (manquants.length) {
    const lues = await altitudesDe(manquants, progres);
    cache?.ajouter(manquants, lues);
    let m = 0;
    for (let j = 0; j < valeurs.length; j++) if (valeurs[j] === null) valeurs[j] = lues[m++];
  }
  return interpolerAltitudes(points.length, indices, valeurs as number[]);
}

/** Réponse utile de l'API de métadonnées Street View. */
export interface MetaPano {
  status: string;
  pano_id?: string;
  copyright?: string;
  location?: { lat: number; lng: number };
  error_message?: string;
}

/**
 * Garde-t-on cette photo ? Seulement une photo de la voiture Google (pas les photos 360° de
 * particuliers, souvent prises à l'intérieur), à moins de 20 m du point du parcours.
 */
export function photoAcceptable(meta: MetaPano, point: LatLng): boolean {
  if (meta.status !== 'OK' || !meta.pano_id) return false;
  if (!/google/i.test(meta.copyright ?? '')) return false;
  if (meta.location && distance(meta.location, point) > DISTANCE_MAX_PHOTO_M) return false;
  return true;
}

/**
 * Panorama Street View le plus proche de chaque point, via l'API de métadonnées (gratuite).
 */
export async function trouverPanoramas(
  points: LatLng[],
  cle: string,
  progres?: Progression,
  etape = 'Photos Street View',
  parallele = 8,
  signal?: AbortSignal
): Promise<(string | null)[]> {
  const resultats: (string | null)[] = new Array(points.length).fill(null);
  let suivant = 0;
  let faits = 0;
  let erreurCle: Error | null = null;
  async function ouvrier() {
    while (suivant < points.length && !erreurCle && !signal?.aborted) {
      const i = suivant++;
      const p = points[i];
      const url =
        `https://maps.googleapis.com/maps/api/streetview/metadata?location=${p.lat},${p.lng}` +
        `&radius=25&source=outdoor&key=${encodeURIComponent(cle)}`;
      try {
        const meta = (await (await fetch(url)).json()) as MetaPano;
        if (meta.status === 'REQUEST_DENIED') erreurCle = new Error(`Clé Google refusée : ${meta.error_message ?? ''}`);
        else if (photoAcceptable(meta, p)) resultats[i] = meta.pano_id!;
      } catch {
        /* point sans photo */
      }
      faits++;
      if (faits % 20 === 0 || faits === points.length) progres?.(etape, faits, points.length);
    }
  }
  await Promise.all(Array.from({ length: parallele }, ouvrier));
  if (signal?.aborted) throw new DOMException('Préparation annulée', 'AbortError');
  if (erreurCle) throw erreurCle;
  return resultats;
}

/** Part des points sans photo. */
export function partSansPhoto(panos: (string | null)[]): number {
  return panos.length ? panos.filter((p) => !p).length / panos.length : 1;
}

// --- Assemblage (pur, testé) ----------------------------------------------------

/** Point de la vignette : le sommet pour un col, le milieu sinon ; le point avec photo le plus proche. */
export function choisirVignette(points: PointParcours[], type: TypeParcours): Parcours['vignette'] {
  if (!points.length) return null;
  const vise = type === 'col' ? points.length - 1 : Math.floor(points.length / 2);
  let meilleur = -1;
  for (let ecart = 0; ecart < points.length; ecart++) {
    for (const i of [vise - ecart, vise + ecart]) {
      if (i >= 0 && i < points.length && points[i].pano) {
        meilleur = i;
        break;
      }
    }
    if (meilleur >= 0) break;
  }
  if (meilleur < 0) return null;
  // Orientation dans le sens du trajet (vers 20 m plus loin, ou depuis 20 m avant en fin de parcours).
  const ia = Math.max(0, Math.min(meilleur, points.length - 3));
  const a = points[ia];
  const b = points[Math.min(points.length - 1, ia + 2)];
  return { i: meilleur, pano: points[meilleur].pano!, cap: Math.round(cap(a, b)) };
}

/** Pente la plus raide tenue sur `longueur` mètres. */
export function penteMaxTenue(points: PointParcours[], longueur = 100): number {
  const n = Math.max(1, Math.round(longueur / PAS_M));
  let max = 0;
  for (let i = 0; i + n < points.length; i++) {
    const dd = points[i + n].d - points[i].d;
    if (dd > 0) max = Math.max(max, ((points[i + n].alt - points[i].alt) / dd) * 100);
  }
  return Math.round(max * 10) / 10;
}

export function construireParcours(
  demande: Pick<Demande, 'id' | 'nom'> & Partial<Demande>,
  echantillons: { d: number; p: LatLng }[],
  altitudesBrutes: number[],
  panos: (string | null)[],
  avertissements: string[] = []
): Parcours {
  const distances = echantillons.map((e) => e.d);
  const relief = corrigerRelief(altitudesBrutes, distances, PAS_M, LISSAGE_M, PENTE_MAX);
  const points: PointParcours[] = echantillons.map((e, i) => ({
    d: Math.round(e.d * 10) / 10,
    lat: Math.round(e.p.lat * 1e6) / 1e6,
    lng: Math.round(e.p.lng * 1e6) / 1e6,
    alt: Math.round(relief.alt[i] * 10) / 10,
    pente: Math.round(relief.pente[i] * 10) / 10,
    pano: panos[i] ?? null
  }));
  const type = demande.type ?? 'balade';
  const avert = [...avertissements];
  if (relief.plafonnees > SEUIL_AVERTISSEMENT_RELIEF) {
    avert.push('Le relief de ce parcours est approximatif, les conseils de résistance aussi.');
  }
  const parcours: Parcours = {
    id: demande.id,
    nom: demande.nom,
    longueur_m: Math.round(distances[distances.length - 1] ?? 0),
    denivele_positif_m: Math.round(denivelePositif(relief.alt)),
    prepare_le: new Date().toISOString(),
    points,
    version: VERSION_PARCOURS,
    type,
    sous_titre: demande.sous_titre,
    passages: demande.passages,
    vignette: choisirVignette(points, type),
    avertissements: avert
  };
  parcours.pente_max = penteMaxTenue(points);
  const trous = trousDeCouverture(parcours);
  if (trous.length) {
    avert.push(
      `${trous.length} passage(s) sans photo Street View. Ajoute une étape pour les contourner si tu veux.`
    );
  }
  return parcours;
}

/** Tronçons sans panorama d'au moins `seuil` mètres (pour signaler les trous de couverture). */
export function trousDeCouverture(p: Parcours, seuil = TROU_M): { de: number; a: number }[] {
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

/** Trace rééchantillonnée et ses photos. */
async function traceEtPhotos(
  passages: LatLng[],
  profil: ProfilItineraire,
  cle: string,
  progres?: Progression
) {
  const trace = await calculerTrace(passages, profil);
  const echantillons = reechantillonner(trace, PAS_M);
  const panos = await trouverPanoramas(
    echantillons.map((e) => e.p),
    cle,
    progres,
    profil === 'velo' ? 'Photos Street View' : 'Photos de la variante par les routes'
  );
  return { echantillons, panos };
}

export async function preparerParcours(entree: Demande, cle: string, progres?: Progression): Promise<Parcours> {
  // Copie simple (les objets réactifs de l'interface ne peuvent pas être enregistrés tels quels).
  const demande: Demande = { ...entree, passages: entree.passages.map((p) => ({ lat: p.lat, lng: p.lng })), profilsConnus: undefined };
  progres?.('Itinéraire', 0, 1);
  let choix = await traceEtPhotos(demande.passages, 'velo', cle, progres);
  const avertissements: string[] = [];
  if (partSansPhoto(choix.panos) > SEUIL_VARIANTE) {
    try {
      progres?.('Variante par les routes', 0, 1);
      const variante = await traceEtPhotos(demande.passages, 'voiture', cle, progres);
      if (partSansPhoto(variante.panos) < partSansPhoto(choix.panos)) {
        choix = variante;
        avertissements.push('Itinéraire ajusté pour rester sur des routes photographiées.');
      }
    } catch {
      /* on garde l'itinéraire vélo */
    }
  }
  const altitudes = await obtenirAltitudes(
    choix.echantillons.map((e) => e.p),
    progres,
    entree.profilsConnus ?? []
  );
  return construireParcours(demande, choix.echantillons, altitudes, choix.panos, avertissements);
}

// --- Génération depuis les versants de la bibliothèque (spec 0.7, § 3) -------

/** Un versant parcouru : tracé complet du pied au sommet, profil (altitudes régulières du pied au sommet). */
export interface TronconVersant {
  trace: LatLng[];
  profil: number[];
  sens: 'montee' | 'descente';
}

/** Altitude sur un profil régulier, à la fraction f (0 au pied, 1 au sommet). */
export function altitudeSurFraction(profil: number[], f: number): number {
  if (!profil.length) return 0;
  if (profil.length === 1) return profil[0];
  const x = Math.max(0, Math.min(1, f)) * (profil.length - 1);
  const i = Math.min(profil.length - 2, Math.floor(x));
  return profil[i] + (profil[i + 1] - profil[i]) * (x - i);
}

/**
 * Échantillons tous les 10 m et altitudes d'un parcours fait de versants : la montée (pied → sommet),
 * puis éventuellement la descente d'un autre versant (sommet → pied). Aucun appel réseau.
 */
export function echantillonsDeVersants(troncons: TronconVersant[]): { echantillons: { d: number; p: LatLng }[]; altitudes: number[] } {
  const echantillons: { d: number; p: LatLng }[] = [];
  const altitudes: number[] = [];
  let decalage = 0;
  for (const t of troncons) {
    const trace = t.sens === 'montee' ? t.trace : [...t.trace].reverse();
    const ech = reechantillonner(trace, PAS_M);
    const long = ech[ech.length - 1]?.d ?? 0;
    ech.forEach((e, k) => {
      if (k === 0 && echantillons.length) return; // le sommet n'est compté qu'une fois
      const f = long > 0 ? e.d / long : 0;
      echantillons.push({ d: decalage + e.d, p: e.p });
      altitudes.push(altitudeSurFraction(t.profil, t.sens === 'montee' ? f : 1 - f));
    });
    decalage += long;
  }
  return { echantillons, altitudes };
}

/** Prépare un parcours de versants : seules les photos Street View demandent le réseau (spec 0.7, § 3.1 et 3.2). */
export async function preparerDepuisVersants(
  demande: Pick<Demande, 'id' | 'nom' | 'sous_titre'>,
  troncons: TronconVersant[],
  cle: string,
  progres?: Progression,
  signal?: AbortSignal
): Promise<Parcours> {
  const { echantillons, altitudes } = echantillonsDeVersants(troncons);
  const panos = await trouverPanoramas(
    echantillons.map((e) => e.p),
    cle,
    progres,
    'Photos Street View',
    8,
    signal
  );
  const passages = [troncons[0].trace[0], ...troncons.slice(1).map((t) => t.trace[0])].map((p) => ({ lat: p.lat, lng: p.lng }));
  return construireParcours({ ...demande, type: 'col', passages }, echantillons, altitudes, panos);
}
