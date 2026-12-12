// Niveau conseillé, vitesse virtuelle et annonces de changement de niveau.

import type { Reglages } from './reglages';
import { penteMoyenneDevant, type PointParcours } from './parcours';

export const LONGUEUR_PENTE_M = 100; // la pente est moyennée sur les 100 m qui suivent
export const ECART_MIN_CHANGEMENTS_S = 30; // jamais plus d'un changement par 30 s
export const STABILITE_M = 100; // un nouveau niveau doit tenir au moins 100 m

/** N = min(Nmax, max(1, Nplat + arrondi(p / s))) */
export function niveauConseille(pente: number, r: Reglages): number {
  const brut = r.niveauPlat + Math.round(pente / r.pasPente);
  return Math.min(r.niveauMax, Math.max(1, brut));
}

/** f(p) = min(1,2 ; max(0,5 ; 1 − 0,06 p)) : ralentit dans les côtes, accélère un peu en descente. */
export function facteurPente(pente: number): number {
  return Math.min(1.2, Math.max(0.5, 1 - 0.06 * pente));
}

/** Développement en mètres par tour de pédale, d'après la vitesse voulue à 60 tours/min. */
export function developpement(r: Reglages): number {
  return r.vitesseA60 / 3.6; // à 60 tr/min, 1 tour par seconde
}

/** Vitesse virtuelle en m/s. */
export function vitesse(cadence: number, pente: number, r: Reglages): number {
  if (cadence <= 0) return 0;
  return (cadence / 60) * developpement(r) * facteurPente(pente);
}

export interface EtatNiveau {
  niveau: number;
  annonce: { niveau: number; resteS: number } | null;
  vientDeChanger: boolean;
  annonceDebute: boolean;
}

/**
 * Suit le niveau conseillé pendant la séance : regarde devant (délai d'annonce × vitesse),
 * annonce le changement à l'avance, puis l'applique, en respectant l'écart minimal.
 */
export class Annonceur {
  private niveau: number | null = null;
  private dernierChangement = -Infinity;
  private annonce: { niveau: number; fin: number } | null = null;

  constructor(
    private points: PointParcours[],
    private reglages: Reglages
  ) {}

  private cible(d: number): number {
    return niveauConseille(penteMoyenneDevant(this.points, d, LONGUEUR_PENTE_M), this.reglages);
  }

  /** d en mètres, v en m/s, t en secondes. */
  maj(d: number, v: number, t: number): EtatNiveau {
    let vientDeChanger = false;
    let annonceDebute = false;

    if (this.niveau === null) {
      this.niveau = this.cible(d);
      this.dernierChangement = t;
    }

    if (this.annonce) {
      if (t >= this.annonce.fin) {
        this.niveau = this.annonce.niveau;
        this.dernierChangement = t;
        this.annonce = null;
        vientDeChanger = true;
      }
    } else if (v > 0.5) {
      const delai = this.reglages.delaiAnnonce;
      const dFutur = d + v * delai;
      const futur = this.cible(dFutur);
      const stable =
        this.cible(dFutur + STABILITE_M / 2) === futur && this.cible(dFutur + STABILITE_M) === futur;
      const assezEspace = t + delai - this.dernierChangement >= ECART_MIN_CHANGEMENTS_S;
      if (futur !== this.niveau && stable && assezEspace) {
        this.annonce = { niveau: futur, fin: t + delai };
        annonceDebute = true;
      }
    }

    return {
      niveau: this.niveau,
      annonce: this.annonce
        ? { niveau: this.annonce.niveau, resteS: Math.max(0, Math.ceil(this.annonce.fin - t)) }
        : null,
      vientDeChanger,
      annonceDebute
    };
  }
}
