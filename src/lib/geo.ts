// Calculs géographiques purs : distances, caps, rééchantillonnage, lissage, pentes.

export interface LatLng {
  lat: number;
  lng: number;
}

const R = 6371000; // rayon terrestre moyen, en mètres
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Distance en mètres entre deux points (formule de haversine). */
export function distance(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Cap en degrés (0 = nord, 90 = est) pour aller de a vers b. */
export function cap(a: LatLng, b: LatLng): number {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x =
    Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

function interpoler(a: LatLng, b: LatLng, t: number): LatLng {
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

/**
 * Rééchantillonne une trace en points espacés de `pas` mètres (le dernier point est conservé).
 * Retourne les points et leur distance depuis le départ.
 */
export function reechantillonner(trace: LatLng[], pas: number): { d: number; p: LatLng }[] {
  if (trace.length === 0) return [];
  const sortie: { d: number; p: LatLng }[] = [{ d: 0, p: trace[0] }];
  let parcouru = 0; // distance cumulée jusqu'au début du segment courant
  let prochain = pas;
  for (let i = 1; i < trace.length; i++) {
    const a = trace[i - 1];
    const b = trace[i];
    const seg = distance(a, b);
    if (seg === 0) continue;
    while (prochain <= parcouru + seg) {
      sortie.push({ d: prochain, p: interpoler(a, b, (prochain - parcouru) / seg) });
      prochain += pas;
    }
    parcouru += seg;
  }
  const dernier = sortie[sortie.length - 1];
  if (parcouru - dernier.d > pas / 4) sortie.push({ d: parcouru, p: trace[trace.length - 1] });
  return sortie;
}

/** Moyenne glissante centrée sur une fenêtre de `fenetre` mètres (points régulièrement espacés de `pas`). */
export function lisser(valeurs: number[], pas: number, fenetre: number): number[] {
  const demi = Math.max(0, Math.round(fenetre / pas / 2));
  return valeurs.map((_, i) => {
    let somme = 0;
    let n = 0;
    for (let j = Math.max(0, i - demi); j <= Math.min(valeurs.length - 1, i + demi); j++) {
      somme += valeurs[j];
      n++;
    }
    return somme / n;
  });
}

/** Pentes en % entre points successifs (la pente du point i va de i à i+1 ; le dernier reprend la précédente). */
export function pentes(altitudes: number[], distances: number[]): number[] {
  const p = altitudes.map((alt, i) => {
    if (i === altitudes.length - 1) return 0;
    const dd = distances[i + 1] - distances[i];
    return dd > 0 ? ((altitudes[i + 1] - alt) / dd) * 100 : 0;
  });
  if (p.length > 1) p[p.length - 1] = p[p.length - 2];
  return p;
}

/** Dénivelé positif cumulé, en mètres. */
export function denivelePositif(altitudes: number[]): number {
  let total = 0;
  for (let i = 1; i < altitudes.length; i++) total += Math.max(0, altitudes[i] - altitudes[i - 1]);
  return total;
}

/**
 * Corrige un profil bruité (spec 0.2, Q6) : lissage sur `fenetre` mètres, pentes plafonnées à
 * ±`penteMax` %, puis altitudes reconstruites à partir des pentes corrigées (profil cohérent).
 * `plafonnees` est la part des points dont la pente lissée dépassait le plafond.
 */
export function corrigerRelief(
  altitudesBrutes: number[],
  distances: number[],
  pas: number,
  fenetre: number,
  penteMax: number
): { alt: number[]; pente: number[]; plafonnees: number } {
  const lisse = lisser(altitudesBrutes, pas, fenetre);
  const brutes = pentes(lisse, distances);
  let depassements = 0;
  const pente = brutes.map((p) => {
    if (Math.abs(p) > penteMax) depassements++;
    return Math.max(-penteMax, Math.min(penteMax, p));
  });
  const alt = [lisse[0] ?? 0];
  for (let i = 1; i < lisse.length; i++) {
    alt.push(alt[i - 1] + (pente[i - 1] / 100) * (distances[i] - distances[i - 1]));
  }
  return { alt, pente, plafonnees: lisse.length ? depassements / lisse.length : 0 };
}
