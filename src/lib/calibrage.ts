// Calibrage de l'effort (spec 0.2, Q8) : cadence de croisière au niveau du plat, puis un niveau de
// plus chaque minute jusqu'à « C'est dur » ou une baisse nette de cadence.

export const DUREE_PLAT_S = 120;
export const DUREE_PALIER_S = 60;
export const TENU_MIN_S = 30; // un palier compte comme tenu après 30 s
export const BAISSE_CADENCE = 0.75; // arrêt si la cadence reste sous 75 % de la croisière…
export const DUREE_BAISSE_S = 20; // … pendant 20 s

export type Phase = 'plat' | 'paliers' | 'fini';

export interface EtatCalibrage {
  phase: Phase;
  niveau: number; // niveau demandé sur la console
  resteS: number; // secondes restantes dans l'étape
  vientDeMonter: boolean; // il faut appuyer sur UP maintenant
  croisiere: number | null;
  resultat: number | null; // niveau « côte raide »
  raison: 'dur' | 'cadence' | 'max' | null;
}

const mediane = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export class Calibrage {
  private debut: number | null = null;
  private debutPalier = 0;
  private echantillons: number[] = [];
  private sousLeSeuilDepuis: number | null = null;
  private e: EtatCalibrage;

  constructor(
    private niveauPlat: number,
    private nombreNiveaux: number
  ) {
    this.e = {
      phase: 'plat', niveau: niveauPlat, resteS: DUREE_PLAT_S, vientDeMonter: false,
      croisiere: null, resultat: null, raison: null
    };
  }

  /** t en secondes, cadence en tr/min. */
  maj(t: number, cadence: number): EtatCalibrage {
    this.e.vientDeMonter = false;
    if (this.e.phase === 'fini') return { ...this.e };
    this.debut ??= t;
    const ecoule = t - this.debut;

    if (this.e.phase === 'plat') {
      if (ecoule >= DUREE_PLAT_S / 2 && cadence > 0) this.echantillons.push(cadence);
      this.e.resteS = Math.max(0, Math.ceil(DUREE_PLAT_S - ecoule));
      if (ecoule >= DUREE_PLAT_S) {
        this.e.croisiere = Math.round(mediane(this.echantillons)) || null;
        this.monter(t);
      }
      return { ...this.e };
    }

    // Paliers
    const auPalier = t - this.debutPalier;
    this.e.resteS = Math.max(0, Math.ceil(DUREE_PALIER_S - auPalier));
    const seuil = (this.e.croisiere ?? 0) * BAISSE_CADENCE;
    if (this.e.croisiere && cadence < seuil) {
      this.sousLeSeuilDepuis ??= t;
      if (t - this.sousLeSeuilDepuis >= DUREE_BAISSE_S) return this.finir(this.e.niveau - 1, 'cadence');
    } else {
      this.sousLeSeuilDepuis = null;
    }
    if (auPalier >= DUREE_PALIER_S) {
      if (this.e.niveau >= this.nombreNiveaux) return this.finir(this.nombreNiveaux, 'max');
      this.monter(t);
    }
    return { ...this.e };
  }

  /** Elle touche « C'est dur ». */
  dur(t: number): EtatCalibrage {
    if (this.e.phase !== 'paliers') return this.finir(this.niveauPlat + 1, 'dur');
    const tenu = t - this.debutPalier >= TENU_MIN_S;
    return this.finir(tenu ? this.e.niveau : this.e.niveau - 1, 'dur');
  }

  private monter(t: number) {
    this.e.phase = 'paliers';
    this.e.niveau += 1;
    this.e.vientDeMonter = true;
    this.e.resteS = DUREE_PALIER_S;
    this.debutPalier = t;
    this.sousLeSeuilDepuis = null;
  }

  private finir(niveau: number, raison: EtatCalibrage['raison']): EtatCalibrage {
    this.e.phase = 'fini';
    this.e.resultat = Math.max(this.niveauPlat + 1, Math.min(this.nombreNiveaux, niveau));
    this.e.raison = raison;
    return { ...this.e };
  }
}
