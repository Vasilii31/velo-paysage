// Niveau conseillé, vitesse virtuelle et annonces de changement de niveau.

import type { Reglages } from './reglages';
import { penteMoyenneDevant, type PointParcours } from './parcours';

export const LONGUEUR_PENTE_M = 100; // la pente est moyennée sur les 100 m qui suivent
export const PENTE_MAX = 12; // les pentes sont plafonnées à ±12 %
export const PENTE_COTE = 10; // le niveau « côte raide » correspond à 10 %
export const PAS_DESCENTE = 2; // en descente, un niveau de moins tous les 2 %

/**
 * Échelle unique pour tous les parcours (spec 0.2, Q8) :
 * en montée, N = Nplat + p × (Ncôte − Nplat) / 10 ; en descente, un niveau de moins tous les 2 %.
 */
export function niveauConseille(pente: number, r: Reglages): number {
  const p = Math.max(-PENTE_MAX, Math.min(PENTE_MAX, pente));
  const brut =
    p >= 0
      ? r.niveauPlat + (p * (r.niveauCote - r.niveauPlat)) / PENTE_COTE
      : r.niveauPlat + p / PAS_DESCENTE;
  return Math.min(r.nombreNiveaux, Math.max(1, Math.round(brut)));
}

/** Pente (en %) qui fait passer d'un niveau au suivant, pour l'affichage (« un niveau tous les 1,7 % »). */
export function pourcentParNiveau(r: Reglages): number {
  return PENTE_COTE / Math.max(1, r.niveauCote - r.niveauPlat);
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

export const ECART_MIN_S = 10; // au moins 10 s entre deux annonces d'un seul niveau (spec 0.5, R4)
export const TENUE_UN_NIVEAU_M = 300; // un écart d'un seul niveau doit tenir 300 m pour être annoncé
export const TENUE_GRAND_ECART_M = 100; // un écart de deux niveaux ou plus doit tenir 100 m (pas de pic isolé)
export const HORIZON_MAX_M = 1500; // jusqu'où l'on regarde devant
const PAS_M = 10;

export interface EtatNiveau {
  niveau: number;
  /** Changement annoncé : niveau visé et appuis (+5, −7) à faire à la fin du compte à rebours. */
  annonce: { niveau: number; ecart: number; resteS: number } | null;
  vientDeChanger: boolean;
  annonceDebute: boolean;
}

/**
 * Suit le niveau conseillé pendant la séance (spec 0.5, R4).
 * Un changement est annoncé en une seule fois, directement au niveau visé, pour tomber au moment
 * où la pente change. Un écart d'un niveau n'est annoncé que s'il tient 300 m, et au moins 10 s
 * après le changement précédent ; un écart de deux niveaux ou plus l'est tout de suite.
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

  /** Vrai si, sur [x, x + longueur], le niveau visé reste du même côté que `sens` à au moins `ecartMin` niveaux. */
  private tient(x: number, longueur: number, niveau: number, sens: number, ecartMin: number): boolean {
    for (let y = x; y <= x + longueur; y += PAS_M) {
      if ((this.cible(y) - niveau) * sens < ecartMin) return false;
    }
    return true;
  }

  /**
   * Prochain changement devant d : position où le nouveau niveau est atteint, et ce niveau.
   * La pente étant moyennée sur 100 m devant, le niveau passe par des valeurs intermédiaires
   * pendant 100 m : on vise celui du bout de cette transition.
   */
  private prochainChangement(d: number, horizon: number): { x: number; niveau: number } | null {
    const niveau = this.niveau!;
    const fin = Math.min(d + horizon, this.points[this.points.length - 1].d);
    for (let x0 = d; x0 <= fin; x0 += PAS_M) {
      const n0 = this.cible(x0);
      if (n0 === niveau) continue;
      const sens = Math.sign(n0 - niveau);
      const vise = this.cible(x0 + LONGUEUR_PENTE_M);
      if (Math.sign(vise - niveau) !== sens) continue; // simple bosse plus courte que 100 m
      let x = x0;
      while (x < x0 + LONGUEUR_PENTE_M && this.cible(x) !== vise) x += PAS_M;
      const ecart = Math.abs(vise - niveau);
      const ok =
        ecart >= 2
          ? this.tient(x, TENUE_GRAND_ECART_M, niveau, sens, 2)
          : this.tient(x, TENUE_UN_NIVEAU_M, niveau, sens, 1);
      if (ok) return { x, niveau: vise };
      // Écart trop court : on cherche plus loin, après lui.
    }
    return null;
  }

  /** d en mètres, v en m/s, t en secondes. */
  maj(d: number, v: number, t: number): EtatNiveau {
    let vientDeChanger = false;
    let annonceDebute = false;

    if (this.niveau === null) {
      this.niveau = this.cible(d);
      this.dernierChangement = -Infinity;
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
      const c = this.prochainChangement(d, Math.min(HORIZON_MAX_M, v * delai + LONGUEUR_PENTE_M));
      if (c && (c.x - d) / v <= delai) {
        const ecart = c.niveau - this.niveau;
        const assezLoin = Math.abs(ecart) >= 2 || t + delai - this.dernierChangement >= ECART_MIN_S;
        if (assezLoin) {
          this.annonce = { niveau: c.niveau, fin: t + delai };
          annonceDebute = true;
        }
      }
    }

    return {
      niveau: this.niveau,
      annonce: this.annonce
        ? {
            niveau: this.annonce.niveau,
            ecart: this.annonce.niveau - this.niveau,
            resteS: Math.max(0, Math.ceil(this.annonce.fin - t))
          }
        : null,
      vientDeChanger,
      annonceDebute
    };
  }
}
