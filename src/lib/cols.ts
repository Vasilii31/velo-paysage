// Favoris et cols déjà faits (spec 0.4, § 5), gardés sur l'appareil et dans la sauvegarde.

import type { Parcours } from './parcours';
import type { Sortie } from './sorties';

export interface MarquesCols {
  favoris: string[]; // identifiants de cols de la bibliothèque
  faits: string[]; // cols cochés à la main « Je l'ai déjà monté »
}

export const MARQUES_VIDES: MarquesCols = { favoris: [], faits: [] };
const CLE = 'velo.cols.v1';

export function normaliserMarques(m: Partial<MarquesCols> | null | undefined): MarquesCols {
  const liste = (x: unknown) => (Array.isArray(x) ? [...new Set(x.filter((v) => typeof v === 'string'))] : []);
  return { favoris: liste(m?.favoris), faits: liste(m?.faits) };
}

export function chargerMarques(stockage: Pick<Storage, 'getItem'> = localStorage): MarquesCols {
  try {
    return normaliserMarques(JSON.parse(stockage.getItem(CLE) ?? 'null'));
  } catch {
    return { ...MARQUES_VIDES };
  }
}

export function sauverMarques(m: MarquesCols, stockage: Pick<Storage, 'setItem'> = localStorage): MarquesCols {
  const propre = normaliserMarques(m);
  stockage.setItem(CLE, JSON.stringify(propre));
  return propre;
}

const basculer = (liste: string[], id: string) => (liste.includes(id) ? liste.filter((x) => x !== id) : [...liste, id]);
export const basculerFavori = (m: MarquesCols, id: string): MarquesCols => ({ ...m, favoris: basculer(m.favoris, id) });
export const basculerFait = (m: MarquesCols, id: string): MarquesCols => ({ ...m, faits: basculer(m.faits, id) });

/** Cols déjà faits : cochés à la main, ou passés par une sortie terminée qui n'est pas fictive. */
export function colsFaits(m: MarquesCols, sorties: Sortie[], parcours: Pick<Parcours, 'id' | 'colId'>[]): Set<string> {
  const colDe = new Map(parcours.filter((p) => p.colId).map((p) => [p.id, p.colId!]));
  const faits = new Set(m.faits);
  for (const s of sorties) {
    const c = colDe.get(s.parcoursId);
    if (c && s.termine && !s.fictive) faits.add(c);
  }
  return faits;
}

/** Un col gravi par le compte : date de la première montée et nombre de montées (spec 0.8, § 6.1). */
export interface ColGravi {
  id: string;
  premiere: string; // ISO
  montees: number;
}

/**
 * Cols gravis d'après les sorties : ceux notés par la séance (sommet atteint, ou balade passée à moins de 100 m),
 * et, pour les sorties sans cette note, le col d'un parcours de col terminé.
 */
export function colsGravis(sorties: Sortie[], colDe: Map<string, string>): Map<string, ColGravi> {
  const res = new Map<string, ColGravi>();
  for (const s of [...sorties].sort((a, b) => a.date.localeCompare(b.date))) {
    if (s.fictive) continue;
    const ids = s.cols ?? (s.termine && colDe.get(s.parcoursId) ? [colDe.get(s.parcoursId)!] : []);
    for (const id of new Set(ids)) {
      const g = res.get(id);
      if (g) g.montees++;
      else res.set(id, { id, premiere: s.date, montees: 1 });
    }
  }
  return res;
}
