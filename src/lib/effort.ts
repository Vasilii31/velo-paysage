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

export const ECART_MARCHES_S = 6; // plancher entre deux marches d'une même progression
export const ECART_CHANGEMENT_SENS_S = 30; // entre une montée et une descente de niveau
export const STABILITE_M = 100; // un nouveau niveau doit tenir au moins 100 m
export const HORIZON_MAX_M = 1500; // jusqu'où l'on regarde devant

export interface EtatNiveau {
  niveau: number;
  /** Marche annoncée : niveau visé à la fin du compte à rebours, puis les marches suivantes prévues. */
  annonce: { niveau: number; resteS: number; puis: number[] } | null;
  vientDeChanger: boolean;
  annonceDebute: boolean;
}

/**
 * Suit le niveau conseillé pendant la séance, une marche à la fois (spec 0.2, Q7).
 * Les marches suivent la route : on regarde devant, et une marche est annoncée dès qu'il faut
 * commencer pour atteindre le bon niveau à temps, sachant qu'il faut le délai d'annonce pour la
 * première marche et au moins 6 s entre deux marches d'une même progression.
 */
export class Annonceur {
  private niveau: number | null = null;
  private dernierChangement = -Infinity;
  private dernierSens = 0;
  private annonce: { niveau: number; fin: number; puis: number[] } | null = null;

  constructor(
    private points: PointParcours[],
    private reglages: Reglages
  ) {}

  private cible(d: number): number {
    return niveauConseille(penteMoyenneDevant(this.points, d, LONGUEUR_PENTE_M), this.reglages);
  }

  /** Niveau visé à la position x, s'il est tenu sur STABILITE_M (sinon null). */
  private cibleStable(x: number): number | null {
    const n = this.cible(x);
    return this.cible(x + STABILITE_M / 2) === n && this.cible(x + STABILITE_M) === n ? n : null;
  }

  /**
   * Cherche s'il faut lancer une marche maintenant. Renvoie le sens (+1 / −1), le délai à annoncer
   * et la suite des niveaux prévus, ou null.
   */
  private prochaineMarche(d: number, v: number, t: number) {
    const niveau = this.niveau!;
    const enProgression = t - this.dernierChangement < ECART_MARCHES_S + this.reglages.delaiAnnonce;
    const delai = enProgression && this.dernierSens !== 0 ? ECART_MARCHES_S : this.reglages.delaiAnnonce;
    const horizon = Math.min(HORIZON_MAX_M, v * (delai + ECART_MARCHES_S * this.reglages.nombreNiveaux));
    let sens = 0;
    let lancer = false;
    let extreme = niveau;
    for (let x = d; x <= d + horizon; x += 10) {
      const n = this.cibleStable(x);
      if (n === null || n === niveau) continue;
      const s = Math.sign(n - niveau);
      if (sens === 0) sens = s;
      if (s !== sens) break; // la route change de sens plus loin : on s'arrête là
      const k = Math.abs(n - niveau); // marches nécessaires pour être au bon niveau en x
      const tempsDispo = (x - d) / v;
      const tempsNecessaire = delai + (k - 1) * ECART_MARCHES_S;
      if (tempsDispo <= tempsNecessaire) lancer = true;
      if (sens > 0 ? n > extreme : n < extreme) extreme = n;
    }
    if (!lancer || sens === 0) return null;
    const ecartMin = sens === this.dernierSens || this.dernierSens === 0 ? ECART_MARCHES_S : ECART_CHANGEMENT_SENS_S;
    if (t + delai - this.dernierChangement < ecartMin) return null;
    const puis: number[] = [];
    for (let n = niveau + 2 * sens; sens > 0 ? n <= extreme : n >= extreme; n += sens) puis.push(n);
    return { sens, delai, puis };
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
        this.dernierSens = Math.sign(this.annonce.niveau - this.niveau);
        this.niveau = this.annonce.niveau;
        this.dernierChangement = t;
        this.annonce = null;
        vientDeChanger = true;
      }
    } else if (v > 0.5) {
      const m = this.prochaineMarche(d, v, t);
      if (m) {
        this.annonce = { niveau: this.niveau + m.sens, fin: t + m.delai, puis: m.puis };
        annonceDebute = true;
      }
    }

    return {
      niveau: this.niveau,
      annonce: this.annonce
        ? {
            niveau: this.annonce.niveau,
            resteS: Math.max(0, Math.ceil(this.annonce.fin - t)),
            puis: this.annonce.puis
          }
        : null,
      vientDeChanger,
      annonceDebute
    };
  }
}
