// Types et règles partagés entre l'app, le Worker (/api) et la tâche de nuit (spec 0.8, § 2).

/** Un parcours tel que le liste l'écran Parcours, sans son contenu (tracé, profil, photos). */
export interface ParcoursResume {
  id: string;
  type: 'col' | 'balade';
  nom: string;
  sous_titre: string;
  region: string | null;
  difficulte: number; // FIETS de la montée principale
  longueur_m: number;
  denivele_m: number;
  createur: string; // prénom, « Suggestion du jour » ou « ? »
  createurMoi: boolean;
  cree_le: string; // ISO
  suggestion: string | null; // AAAA-MM-JJ si suggestion du jour
  colId: string | null;
  vignette: { pano: string; cap: number } | null;
  masque: boolean;
}

export interface Compte {
  email: string;
  prenom: string | null;
  admin: boolean;
  reglages: Record<string, unknown> | null;
}

export const CREATEUR_ADMIN = '@admin';
export const CREATEUR_SUGGESTION = '@suggestion';
export const NOM_SUGGESTION = 'Suggestion du jour';

/** Le contenu d'un parcours est rangé en morceaux de 90 000 caractères (limites de D1). */
export const TAILLE_MORCEAU = 90_000;
export function decouper(texte: string, taille = TAILLE_MORCEAU): string[] {
  const res: string[] = [];
  for (let i = 0; i < texte.length; i += taille) res.push(texte.slice(i, i + taille));
  return res.length ? res : [''];
}

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS comptes (email TEXT PRIMARY KEY, prenom TEXT, reglages TEXT, cree_le TEXT)`,
  `CREATE TABLE IF NOT EXISTS parcours (id TEXT PRIMARY KEY, type TEXT NOT NULL, nom TEXT NOT NULL, sous_titre TEXT,
     region TEXT, difficulte REAL, longueur_m REAL, denivele_m REAL, createur TEXT, cree_le TEXT, suggestion TEXT,
     col_id TEXT, vignette TEXT, morceaux INTEGER)`,
  `CREATE TABLE IF NOT EXISTS parcours_contenu (id TEXT NOT NULL, n INTEGER NOT NULL, texte TEXT, PRIMARY KEY (id, n))`,
  `CREATE TABLE IF NOT EXISTS sorties (id TEXT PRIMARY KEY, compte TEXT NOT NULL, parcours_id TEXT, date TEXT, contenu TEXT)`,
  `CREATE INDEX IF NOT EXISTS sorties_compte ON sorties (compte, date)`,
  `CREATE INDEX IF NOT EXISTS sorties_parcours ON sorties (parcours_id)`,
  `CREATE TABLE IF NOT EXISTS masques (compte TEXT NOT NULL, parcours_id TEXT NOT NULL, PRIMARY KEY (compte, parcours_id))`,
  `CREATE TABLE IF NOT EXISTS meta (cle TEXT PRIMARY KEY, valeur TEXT)`
];

/** Ce qu'il faut d'un parcours pour calculer son résumé. */
interface PointMin {
  d: number;
  alt: number;
}

/**
 * Difficulté (FIETS) de la montée principale : du point le plus bas avant le sommet jusqu'au sommet.
 * Même formule que la bibliothèque de cols.
 */
export function difficulteParcours(points: PointMin[]): number {
  if (points.length < 2) return 0;
  let iHaut = 0;
  for (let i = 1; i < points.length; i++) if (points[i].alt > points[iHaut].alt) iHaut = i;
  let iBas = 0;
  for (let i = 1; i <= iHaut; i++) if (points[i].alt < points[iBas].alt) iBas = i;
  const h = points[iHaut].alt - points[iBas].alt;
  const l = points[iHaut].d - points[iBas].d;
  if (l <= 0 || h <= 0) return 0;
  const v = (h * h) / (l * 10) + Math.max(0, points[iHaut].alt - 1000) / 1000;
  return Math.round(v * 10) / 10;
}
