// Performances : une « sortie » par séance réelle d'au moins 1 km et 3 minutes (spec 0.3).

export interface Sortie {
  id: string;
  date: string; // ISO, début de la sortie
  parcoursId: string;
  parcoursNom: string;
  parcoursLongueur_m: number;
  distance_m: number;
  duree_s: number; // temps de pédalage, pauses exclues
  montee_m: number;
  vitesseMoyenne_kmh: number;
  cadenceMoyenne: number;
  niveauMoyen: number;
  termine: boolean;
  fictive?: boolean; // performance inventée pour tester l'affichage (spec 0.4, § 6)
  /** Temps de pédalage (s) au passage de chaque tranche de 100 m : passages[k] à k × 100 m (spec 0.5, R8). */
  passages?: number[];
  // Ajouts de la 0.8
  echauffement_s?: number; // échauffement avant le départ, hors temps du parcours (§ 5.1)
  cols?: string[]; // cols de la bibliothèque gravis pendant la sortie (§ 6.1)
  prenom?: string; // sorties d'un autre compte (choix du fantôme)
  moi?: boolean;
}

export const PAS_PASSAGE_M = 100;

import type { Parcours } from './parcours';
import type { Reglages } from './reglages';
import { vitesse } from './effort';

export const DISTANCE_MIN_M = 1000;
export const DUREE_MIN_S = 180;

export function estEnregistrable(distance_m: number, duree_s: number): boolean {
  return distance_m >= DISTANCE_MIN_M && duree_s >= DUREE_MIN_S;
}

/** Accumule les mesures pendant la séance (moyennes pondérées par le temps de pédalage). */
export class Compteur {
  duree = 0;
  distance = 0;
  montee = 0;
  private cadenceTemps = 0;
  private niveauTemps = 0;
  readonly passages: number[] = [0];
  readonly debut = new Date().toISOString();

  /** Note le temps de pédalage à chaque tranche de 100 m franchie (position d sur le parcours). */
  passer(d: number): void {
    while (d >= this.passages.length * PAS_PASSAGE_M) this.passages.push(Math.round(this.duree * 10) / 10);
  }

  ajouter(dt: number, dd: number, dMontee: number, cadence: number, niveau: number): void {
    this.duree += dt;
    this.distance += dd;
    this.montee += Math.max(0, dMontee);
    this.cadenceTemps += cadence * dt;
    this.niveauTemps += niveau * dt;
  }

  cadenceMoyenne(): number {
    return this.duree ? this.cadenceTemps / this.duree : 0;
  }

  sortie(parcours: { id: string; nom: string; longueur_m: number }, termine: boolean): Sortie {
    const d = this.duree || 1;
    return {
      id: `sortie-${Date.parse(this.debut)}-${Math.round(Math.random() * 1e6)}`,
      date: this.debut,
      parcoursId: parcours.id,
      parcoursNom: parcours.nom,
      parcoursLongueur_m: parcours.longueur_m,
      distance_m: Math.round(this.distance),
      duree_s: Math.round(this.duree),
      montee_m: Math.round(this.montee),
      vitesseMoyenne_kmh: Math.round((this.distance / d) * 3.6 * 10) / 10,
      cadenceMoyenne: Math.round(this.cadenceTemps / d),
      niveauMoyen: Math.round((this.niveauTemps / d) * 10) / 10,
      termine,
      passages: [...this.passages]
    };
  }
}

/** Sorties terminées d'un parcours, de la plus rapide à la plus lente. */
export function classement(sorties: Sortie[], parcoursId: string): Sortie[] {
  return sorties.filter((s) => s.parcoursId === parcoursId && s.termine).sort((a, b) => a.duree_s - b.duree_s);
}

/** Comparaison avec les sorties terminées précédentes : record, premier passage ou rien. */
export function comparer(
  nouvelle: Sortie,
  precedentes: Sortie[]
): { type: 'premier' } | { type: 'record'; gain_s: number } | { type: 'aucun' } {
  const avant = classement(precedentes.filter((s) => s.id !== nouvelle.id), nouvelle.parcoursId);
  if (!nouvelle.termine) return { type: 'aucun' };
  if (!avant.length) return { type: 'premier' };
  const gain = avant[0].duree_s - nouvelle.duree_s;
  return gain > 0 ? { type: 'record', gain_s: gain } : { type: 'aucun' };
}

// --- Course contre son meilleur temps (spec 0.5, R8) ------------------------------

/**
 * Sortie de référence d'un parcours : la terminée la plus rapide qui a ses temps de passage.
 * Les performances fictives ne comptent qu'en simulation.
 */
export function reference(sorties: Sortie[], parcoursId: string, simulation: boolean): Sortie | null {
  return (
    sorties
      .filter((s) => s.parcoursId === parcoursId && s.termine && (s.passages?.length ?? 0) > 1 && (simulation || !s.fictive))
      .sort((a, b) => a.duree_s - b.duree_s)[0] ?? null
  );
}

/** Temps de la référence à la distance d (interpolé entre deux passages). */
export function tempsA(ref: Sortie, d: number): number {
  const p = ref.passages!;
  const x = Math.max(0, d) / PAS_PASSAGE_M;
  const k = Math.min(p.length - 1, Math.floor(x));
  if (k >= p.length - 1) {
    // Au-delà du dernier passage : on finit à la vitesse moyenne vers la fin de parcours.
    const reste = ref.distance_m - k * PAS_PASSAGE_M;
    if (reste <= 0) return ref.duree_s;
    return p[k] + ((ref.duree_s - p[k]) * (d - k * PAS_PASSAGE_M)) / reste;
  }
  return p[k] + (p[k + 1] - p[k]) * (x - k);
}

/** Position de la référence au temps de pédalage t. */
export function positionA(ref: Sortie, t: number): number {
  const p = ref.passages!;
  if (t >= ref.duree_s) return ref.distance_m;
  let k = 0;
  while (k + 1 < p.length && p[k + 1] <= t) k++;
  if (k + 1 < p.length) {
    const dt = p[k + 1] - p[k];
    return (k + (dt > 0 ? (t - p[k]) / dt : 0)) * PAS_PASSAGE_M;
  }
  const dt = ref.duree_s - p[k];
  return k * PAS_PASSAGE_M + (dt > 0 ? ((t - p[k]) / dt) * (ref.distance_m - k * PAS_PASSAGE_M) : 0);
}

/** Écart avec la référence en secondes à la distance d au temps t : positif = d'avance. */
export function ecartCourse(ref: Sortie, d: number, t: number): number {
  return tempsA(ref, d) - t;
}

export interface Totaux {
  sorties: number;
  distance_m: number;
  montee_m: number;
}

/** Totaux des sorties depuis une date. */
export function totauxDepuis(sorties: Sortie[], depuis: Date): Totaux {
  const t: Totaux = { sorties: 0, distance_m: 0, montee_m: 0 };
  for (const s of sorties) {
    if (new Date(s.date) >= depuis) {
      t.sorties++;
      t.distance_m += s.distance_m;
      t.montee_m += s.montee_m;
    }
  }
  return t;
}

/** Lundi 0 h de la semaine de `jour`, et 1er du mois. */
export function debutSemaine(jour: Date): Date {
  const d = new Date(jour.getFullYear(), jour.getMonth(), jour.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}
export function debutMois(jour: Date): Date {
  return new Date(jour.getFullYear(), jour.getMonth(), 1);
}

// --- Affichage ---------------------------------------------------------------

export function dureeTexte(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.round(s % 60);
  if (h) return `${h} h ${String(m).padStart(2, '0')}`;
  if (m >= 10) return `${m} min`;
  return `${m} min ${String(sec).padStart(2, '0')}`;
}

export function ecartTexte(s: number): string {
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return m ? `${m} min ${String(sec).padStart(2, '0')}` : `${sec} s`;
}

export const dateCourte = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

// --- Performances fictives (spec 0.4, § 6) -------------------------------------

export const FICTIVES_PAR_PARCOURS = 6;
export const FICTIVES_JOURS = 60;

/** Temps de pédalage estimé d'un parcours à une cadence donnée, avec les réglages de vitesse. */
export function tempsEstime(p: Parcours, r: Reglages, cadence = 65): number {
  let t = 0;
  for (let i = 1; i < p.points.length; i++) {
    const dd = p.points[i].d - p.points[i - 1].d;
    t += dd / Math.max(0.5, vitesse(cadence, p.points[i].pente, r));
  }
  return t;
}

/** 6 sorties terminées par parcours, sur les 2 derniers mois, à ± 15 % du temps estimé. */
export function genererFictives(liste: Parcours[], r: Reglages, maintenant = new Date(), alea = Math.random): Sortie[] {
  const res: Sortie[] = [];
  for (const p of liste) {
    if (!p.points?.length) continue;
    const base = tempsEstime(p, r);
    for (let k = 0; k < FICTIVES_PAR_PARCOURS; k++) {
      const date = new Date(maintenant.getTime() - alea() * FICTIVES_JOURS * 86400e3);
      const passages = passagesFictifs(p, r, 0.85 + alea() * 0.3, alea);
      const duree = Math.round(passages.fin);
      res.push({
        id: `fictive-${p.id}-${k}-${Math.round(alea() * 1e6)}`,
        date: date.toISOString(),
        parcoursId: p.id,
        parcoursNom: p.nom,
        parcoursLongueur_m: p.longueur_m,
        distance_m: Math.round(p.longueur_m),
        duree_s: duree,
        montee_m: Math.round(p.denivele_positif_m),
        vitesseMoyenne_kmh: Math.round((p.longueur_m / duree) * 36) / 10,
        cadenceMoyenne: Math.round(60 + alea() * 12),
        niveauMoyen: Math.round((r.niveauPlat + 1 + alea() * 2) * 10) / 10,
        termine: true,
        fictive: true,
        passages: passages.temps
      });
    }
  }
  return res;
}

/**
 * Temps de passage inventés qui suivent le relief : vitesse du modèle à 65 tr/min, multipliée par
 * `allure`, avec des variations lentes (± 10 % environ, sur quelques kilomètres).
 */
export function passagesFictifs(p: Parcours, r: Reglages, allure: number, alea = Math.random): { temps: number[]; fin: number } {
  const temps = [0];
  let t = 0;
  let variation = 1;
  let prochain = PAS_PASSAGE_M;
  for (let i = 1; i < p.points.length; i++) {
    const dd = p.points[i].d - p.points[i - 1].d;
    if (i % 100 === 0) variation = Math.min(1.12, Math.max(0.88, variation + (alea() - 0.5) * 0.08));
    t += (dd / Math.max(0.5, vitesse(65, p.points[i].pente, r))) * allure * variation;
    while (p.points[i].d >= prochain) {
      temps.push(Math.round(t * 10) / 10);
      prochain += PAS_PASSAGE_M;
    }
  }
  return { temps, fin: t };
}

// --- Objectif de la semaine (spec 0.8, § 5.5) -------------------------------------

export const SEANCE_MIN_S = 15 * 60; // une séance compte à partir de 15 min de pédalage, échauffement compris

const jourLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Jours (AAAA-MM-JJ, heure locale) où une séance d'au moins 15 min a été faite. */
export function joursRoules(sorties: Sortie[], minimum = SEANCE_MIN_S): Set<string> {
  const jours = new Set<string>();
  for (const s of sorties) {
    if (s.fictive) continue;
    if (s.duree_s + (s.echauffement_s ?? 0) >= minimum) jours.add(jourLocal(new Date(s.date)));
  }
  return jours;
}

/** Étoiles de la semaine de `jour` : une par jour roulé, au plus une par jour. */
export function etoilesSemaine(sorties: Sortie[], jour = new Date()): number {
  const debut = debutSemaine(jour);
  const jours = joursRoules(sorties);
  let n = 0;
  for (let k = 0; k < 7; k++) {
    const d = new Date(debut);
    d.setDate(d.getDate() + k);
    if (jours.has(jourLocal(d))) n++;
  }
  return n;
}

export { jourLocal };
