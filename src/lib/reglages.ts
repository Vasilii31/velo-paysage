// Réglages de l'utilisatrice, sauvegardés sur l'appareil (localStorage).

export interface Reglages {
  nombreNiveaux: number; // niveaux de résistance de la console du vélo (16 sur son vélo)
  niveauPlat: number; // niveau conseillé sur le plat
  niveauCote: number; // niveau « côte raide » : celui d'une pente de 10 % (calibrage)
  calibreLe: string | null; // date ISO du dernier calibrage
  cadenceCroisiere: number | null; // tr/min mesurés au calibrage
  vitesseA60: number; // km/h à 60 tours/min sur le plat
  delaiAnnonce: number; // secondes d'annonce avant un changement
  son: boolean;
  simulation: boolean; // cadence simulée par un curseur (tests sans capteur)
  miniCarte: boolean; // mini-carte affichée pendant la séance
  zoomPhotos: number; // % de zoom avant entre deux photos (0 à 60)
  dureeFondu: number; // secondes de fondu entre deux photos (0,3 à 2)
  photosAvance: number; // photos préchargées : 0 = automatique (jusqu'à 3), sinon 1 à 3
  // Ajouts de la 0.8 (réglages du compte)
  objectifSemaine: number; // séances par semaine (spec 0.8, § 5.5)
  echauffement: boolean; // 5 min au niveau 3 avant le départ (§ 5.1)
}

export const REGLAGES_DEFAUT: Reglages = {
  nombreNiveaux: 16,
  niveauPlat: 3,
  niveauCote: 8,
  calibreLe: null,
  cadenceCroisiere: null,
  vitesseA60: 15,
  delaiAnnonce: 10,
  son: true,
  simulation: false,
  miniCarte: true,
  zoomPhotos: 15,
  dureeFondu: 1.2,
  photosAvance: 0,
  objectifSemaine: 3,
  echauffement: true
};

export const BORNES = {
  nombreNiveaux: [4, 32],
  vitesseA60: [8, 25],
  delaiAnnonce: [5, 20],
  zoomPhotos: [0, 60],
  dureeFondu: [0.3, 2],
  photosAvance: [0, 3],
  objectifSemaine: [1, 7]
} as const;

const CLE = 'velo.reglages.v2';
const CLE_V1 = 'velo.reglages.v1';

const borner = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Ramène chaque valeur dans sa plage et garde la cohérence entre niveaux. */
export function normaliser(r: Reglages): Reglages {
  const nombreNiveaux = borner(Math.round(r.nombreNiveaux), ...BORNES.nombreNiveaux);
  const niveauPlat = borner(Math.round(r.niveauPlat), 1, nombreNiveaux - 1);
  return {
    nombreNiveaux,
    niveauPlat,
    niveauCote: borner(Math.round(r.niveauCote), niveauPlat + 1, nombreNiveaux),
    calibreLe: typeof r.calibreLe === 'string' ? r.calibreLe : null,
    cadenceCroisiere: typeof r.cadenceCroisiere === 'number' ? Math.round(r.cadenceCroisiere) : null,
    vitesseA60: borner(r.vitesseA60, ...BORNES.vitesseA60),
    delaiAnnonce: borner(Math.round(r.delaiAnnonce), ...BORNES.delaiAnnonce),
    son: !!r.son,
    simulation: !!r.simulation,
    miniCarte: r.miniCarte !== false,
    zoomPhotos: borner(Math.round(r.zoomPhotos / 5) * 5, ...BORNES.zoomPhotos),
    dureeFondu: borner(Math.round(r.dureeFondu * 10) / 10, ...BORNES.dureeFondu),
    photosAvance: borner(Math.round(r.photosAvance ?? 0), ...BORNES.photosAvance),
    objectifSemaine: borner(Math.round(r.objectifSemaine ?? 3), ...BORNES.objectifSemaine),
    echauffement: r.echauffement !== false
  };
}

export function chargerReglages(stockage: Pick<Storage, 'getItem'> = localStorage): Reglages {
  try {
    const brut = stockage.getItem(CLE);
    if (brut) {
      const lu = JSON.parse(brut);
      // 0.5 (R6) : l'ancien zoom par défaut de 35 % devient 15 %, une seule fois.
      if (!lu.zoomV05) {
        if (lu.zoomPhotos === 35) lu.zoomPhotos = 15;
        lu.zoomV05 = true;
      }
      return normaliser({ ...REGLAGES_DEFAUT, ...lu });
    }
    // Reprise des réglages de la 0.1 : on garde vitesse, annonce, son et simulation.
    const ancien = stockage.getItem(CLE_V1);
    if (ancien) {
      const v1 = JSON.parse(ancien);
      return normaliser({
        ...REGLAGES_DEFAUT,
        vitesseA60: v1.vitesseA60 ?? REGLAGES_DEFAUT.vitesseA60,
        delaiAnnonce: v1.delaiAnnonce ?? REGLAGES_DEFAUT.delaiAnnonce,
        son: v1.son ?? true,
        simulation: v1.simulation ?? false
      });
    }
    return { ...REGLAGES_DEFAUT };
  } catch {
    return { ...REGLAGES_DEFAUT };
  }
}

export function sauverReglages(r: Reglages, stockage: Pick<Storage, 'setItem'> = localStorage): Reglages {
  const propre = normaliser(r);
  stockage.setItem(CLE, JSON.stringify({ ...propre, zoomV05: true }));
  return propre;
}
