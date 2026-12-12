// Réglages de l'utilisatrice, sauvegardés sur l'appareil (localStorage).

export interface Reglages {
  nombreNiveaux: number; // niveaux de résistance de la console du vélo
  niveauPlat: number; // niveau conseillé sur le plat
  pasPente: number; // % de pente pour +1 niveau
  niveauMax: number; // niveau conseillé maximal
  vitesseA60: number; // km/h à 60 tours/min sur le plat
  delaiAnnonce: number; // secondes d'annonce avant un changement
  son: boolean;
  simulation: boolean; // cadence simulée par un curseur (tests sans capteur)
}

export const REGLAGES_DEFAUT: Reglages = {
  nombreNiveaux: 8,
  niveauPlat: 3,
  pasPente: 2,
  niveauMax: 6,
  vitesseA60: 15,
  delaiAnnonce: 10,
  son: true,
  simulation: false
};

export const BORNES = {
  nombreNiveaux: [4, 32],
  pasPente: [1, 5],
  vitesseA60: [8, 25],
  delaiAnnonce: [5, 20]
} as const;

const CLE = 'velo.reglages.v1';

const borner = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Ramène chaque valeur dans sa plage et garde la cohérence entre niveaux. */
export function normaliser(r: Reglages): Reglages {
  const nombreNiveaux = borner(Math.round(r.nombreNiveaux), ...BORNES.nombreNiveaux);
  const niveauPlat = borner(Math.round(r.niveauPlat), 1, nombreNiveaux);
  return {
    nombreNiveaux,
    niveauPlat,
    pasPente: borner(r.pasPente, ...BORNES.pasPente),
    niveauMax: borner(Math.round(r.niveauMax), niveauPlat, nombreNiveaux),
    vitesseA60: borner(r.vitesseA60, ...BORNES.vitesseA60),
    delaiAnnonce: borner(Math.round(r.delaiAnnonce), ...BORNES.delaiAnnonce),
    son: !!r.son,
    simulation: !!r.simulation
  };
}

export function chargerReglages(stockage: Pick<Storage, 'getItem'> = localStorage): Reglages {
  try {
    const brut = stockage.getItem(CLE);
    if (!brut) return { ...REGLAGES_DEFAUT };
    return normaliser({ ...REGLAGES_DEFAUT, ...JSON.parse(brut) });
  } catch {
    return { ...REGLAGES_DEFAUT };
  }
}

export function sauverReglages(r: Reglages, stockage: Pick<Storage, 'setItem'> = localStorage): Reglages {
  const propre = normaliser(r);
  stockage.setItem(CLE, JSON.stringify(propre));
  return propre;
}
