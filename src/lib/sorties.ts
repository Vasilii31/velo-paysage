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
}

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
  readonly debut = new Date().toISOString();

  ajouter(dt: number, dd: number, dMontee: number, cadence: number, niveau: number): void {
    this.duree += dt;
    this.distance += dd;
    this.montee += Math.max(0, dMontee);
    this.cadenceTemps += cadence * dt;
    this.niveauTemps += niveau * dt;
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
      termine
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
