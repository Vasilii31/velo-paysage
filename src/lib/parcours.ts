// Format d'un parcours préparé et outils de lecture.

export interface PointParcours {
  d: number; // distance depuis le départ, en mètres
  lat: number;
  lng: number;
  alt: number; // altitude lissée, en mètres
  pente: number; // pente lissée, en %
  pano: string | null; // identifiant du panorama Street View le plus proche, null si aucun
}

export type TypeParcours = 'col' | 'balade' | 'exemple';

export interface Parcours {
  id: string;
  nom: string;
  longueur_m: number;
  denivele_positif_m: number;
  prepare_le: string; // date ISO
  points: PointParcours[]; // espacés régulièrement (10 m)
  // Ajouts de la 0.2 (absents des parcours préparés en 0.1)
  version?: number; // 2 pour un parcours préparé avec la 0.2
  type?: TypeParcours;
  sous_titre?: string; // « depuis Bédoin », « Annecy → Talloires »
  passages?: { lat: number; lng: number }[]; // points choisis, pour repréparer
  vignette?: { i: number; pano: string; cap: number } | null; // photo de la carte d'accueil
  avertissements?: string[];
  pente_max?: number; // pente la plus raide tenue sur 100 m, en %
  // Ajouts de la 0.4
  colId?: string; // col de la bibliothèque monté par ce parcours
  aller_retour?: boolean;
}

export const VERSION_PARCOURS = 2;

/** Index du dernier point dont la distance est <= d (recherche dichotomique). */
export function indexA(points: PointParcours[], d: number): number {
  let bas = 0;
  let haut = points.length - 1;
  if (d <= points[0].d) return 0;
  if (d >= points[haut].d) return haut;
  while (haut - bas > 1) {
    const milieu = (bas + haut) >> 1;
    if (points[milieu].d <= d) bas = milieu;
    else haut = milieu;
  }
  return bas;
}

/** Pente moyenne (en %) sur les `longueur` mètres qui suivent la distance d. */
export function penteMoyenneDevant(points: PointParcours[], d: number, longueur: number): number {
  const i = indexA(points, d);
  const j = indexA(points, d + longueur);
  if (j <= i) return points[i].pente;
  const dd = points[j].d - points[i].d;
  return dd > 0 ? ((points[j].alt - points[i].alt) / dd) * 100 : points[i].pente;
}

/** Panorama à afficher à la distance d : celui du point courant, ou le dernier connu avant. */
export function panoA(points: PointParcours[], d: number): string | null {
  for (let i = indexA(points, d); i >= 0; i--) {
    if (points[i].pano) return points[i].pano;
  }
  return points.find((p) => p.pano)?.pano ?? null;
}
