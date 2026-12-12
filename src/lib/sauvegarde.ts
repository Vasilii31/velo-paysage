// Sauvegarde et restauration des données (sorties, parcours préparés, réglages) dans un fichier.

import type { Parcours } from './parcours';
import { normaliser, REGLAGES_DEFAUT, type Reglages } from './reglages';
import type { Sortie } from './sorties';

export const FORMAT = 'velo-paysage-sauvegarde';

export interface Sauvegarde {
  format: typeof FORMAT;
  version: 1;
  date: string;
  reglages: Reglages;
  parcours: Parcours[];
  sorties: Sortie[];
}

export function construireSauvegarde(reglages: Reglages, parcours: Parcours[], sorties: Sortie[]): Sauvegarde {
  return { format: FORMAT, version: 1, date: new Date().toISOString(), reglages, parcours, sorties };
}

export function nomFichier(jour = new Date()): string {
  const iso = `${jour.getFullYear()}-${String(jour.getMonth() + 1).padStart(2, '0')}-${String(jour.getDate()).padStart(2, '0')}`;
  return `velo-paysage-sauvegarde-${iso}.json`;
}

/** Lit un fichier de sauvegarde ; erreur claire si ce n'en est pas un. */
export function lireSauvegarde(texte: string): Sauvegarde {
  let json: Partial<Sauvegarde>;
  try {
    json = JSON.parse(texte);
  } catch {
    throw new Error("Ce fichier n'est pas une sauvegarde de Vélo Paysage.");
  }
  if (json?.format !== FORMAT) throw new Error("Ce fichier n'est pas une sauvegarde de Vélo Paysage.");
  return {
    format: FORMAT,
    version: 1,
    date: json.date ?? '',
    reglages: normaliser({ ...REGLAGES_DEFAUT, ...(json.reglages ?? {}) }),
    parcours: Array.isArray(json.parcours) ? json.parcours.filter((p) => p?.id && Array.isArray(p.points)) : [],
    sorties: Array.isArray(json.sorties) ? json.sorties.filter((s) => s?.id && s.parcoursId) : []
  };
}
