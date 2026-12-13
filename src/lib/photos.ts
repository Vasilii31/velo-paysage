// Photos de la séance : ordre des photos, préchargement selon la vitesse, netteté (spec 0.4, § 1).

import type { PointParcours } from './parcours';
import { cap } from './geo';

/** Un passage devant une photo. Une même photo peut revenir (aller-retour) : chaque passage a son rang. */
export interface Occurrence {
  pano: string;
  i: number; // premier point du passage
  d: number; // distance de ce point
  cap: number; // sens de la marche à ce point, en degrés
}

export function occurrences(pts: PointParcours[]): Occurrence[] {
  const res: Occurrence[] = [];
  let dernier: string | null = null;
  pts.forEach((p, i) => {
    if (!p.pano || p.pano === dernier) return;
    dernier = p.pano;
    const a = pts[Math.max(0, Math.min(i, pts.length - 3))];
    const b = pts[Math.min(pts.length - 1, Math.max(0, Math.min(i, pts.length - 3)) + 2)];
    res.push({ pano: p.pano, i, d: p.d, cap: cap(a, b) });
  });
  return res;
}

/** Rang du passage à afficher à la distance d : le dernier commencé (0 avant le premier). */
export function rangA(occ: Occurrence[], d: number): number {
  let bas = 0;
  let haut = occ.length - 1;
  if (haut < 0 || d <= occ[0].d) return 0;
  if (d >= occ[haut].d) return haut;
  while (haut - bas > 1) {
    const m = (bas + haut) >> 1;
    if (occ[m].d <= d) bas = m;
    else haut = m;
  }
  return bas;
}

export const AVANCE_S = 3; // secondes de route préchargées
export const AVANCE_MAX = 3;

/**
 * Nombre de photos à précharger devant : environ AVANCE_S secondes de route, entre 1 et 3.
 * reglage = 0 : automatique ; 1 à 3 : nombre maximal choisi dans les réglages.
 */
export function nombreAvance(v: number, reglage: number, occ: Occurrence[], rang: number): number {
  const max = reglage > 0 ? Math.min(AVANCE_MAX, reglage) : AVANCE_MAX;
  const fin = Math.min(occ.length - 1, rang + 4);
  const espacement = fin > rang ? (occ[fin].d - occ[rang].d) / (fin - rang) : 10;
  const voulu = Math.ceil((Math.max(v, 1) * AVANCE_S) / Math.max(3, espacement));
  return Math.max(1, Math.min(max, voulu));
}

/** Zoom d'un passage selon la distance parcourue depuis son point (jusqu'à 1,5 fois l'amplitude). */
export function zoomDe(occ: Occurrence[], rang: number | null, d: number, zoomMax: number): number {
  if (rang === null || rang < 0 || zoomMax === 0 || !occ[rang]) return 1;
  const debut = occ[rang].d;
  const suivant = occ[rang + 1];
  const fin = suivant && suivant.d - debut <= 60 ? suivant.d : debut + 12;
  const prog = Math.max(0, Math.min(1.5, (d - debut) / Math.max(5, fin - debut)));
  return 1 + zoomMax * prog;
}

// --- Netteté : Google ne signale pas quand une photo est nette. On observe ses tuiles :
// une photo est nette quand plus aucune tuile n'arrive depuis CALME_MS (astuce non officielle),
// ou au plus tard MAX_MS après qu'elle a été trouvée.

export const CALME_MS = 400;
export const MIN_MS = 300;
export const MAX_MS = 3000;

/** Identifiant de panorama dans l'adresse d'une tuile Street View, s'il y en a un. */
export function panoDeTuile(url: string): string | null {
  if (!/streetviewpixels|cbk|\/tile|geo[0-9]?\.ggpht/.test(url)) return null;
  const m = /[?&](?:panoid|pano)=([^&]+)/.exec(url);
  return m ? decodeURIComponent(m[1]) : null;
}

export class Nettete {
  private derniere = new Map<string, number>();

  noterTuile(pano: string, t: number) {
    this.derniere.set(pano, t);
  }

  /** La photo `pano`, trouvée à `trouveeA`, est-elle nette à l'instant t ? */
  nette(pano: string, trouveeA: number | null, t: number): boolean {
    if (trouveeA === null) return false;
    const ecoule = t - trouveeA;
    if (ecoule >= MAX_MS) return true;
    const der = this.derniere.get(pano);
    if (der === undefined) return false; // aucune tuile vue encore : on attend (ou MAX_MS)
    return ecoule >= MIN_MS && t - der >= CALME_MS;
  }

  oublier(pano: string) {
    this.derniere.delete(pano);
  }

  /** Branche l'observation des téléchargements du navigateur ; renvoie de quoi l'arrêter. */
  observer(): () => void {
    if (typeof PerformanceObserver === 'undefined') return () => {};
    try {
      performance.setResourceTimingBufferSize?.(2000);
    } catch {
      /* rien */
    }
    const obs = new PerformanceObserver((liste) => {
      for (const e of liste.getEntries()) {
        const p = panoDeTuile(e.name);
        if (p) this.noterTuile(p, e.startTime + e.duration); // même base de temps que performance.now()
      }
      performance.clearResourceTimings?.();
    });
    try {
      obs.observe({ type: 'resource', buffered: false });
    } catch {
      return () => {};
    }
    return () => obs.disconnect();
  }
}

// --- Plan de chargement des emplacements

export interface EtatEmplacement {
  rang: number | null; // passage chargé dans cet emplacement
  nette: boolean;
}

export interface Plan {
  afficher: number | null; // emplacement à montrer (fondu), ou null
  charger: { emplacement: number; rang: number }[];
  sautees: number; // photos jamais montrées en passant à la nouvelle
}

/**
 * Décide quoi montrer et quoi précharger.
 * - On ne montre une photo que si elle est nette ; sinon la photo actuelle reste (et continue de zoomer).
 * - Si la route a dépassé des photos pas prêtes, on montre la plus avancée des photos nettes qui ne sont pas devant.
 * - Les emplacements libres préchargent la photo de la position actuelle et les `avance` suivantes.
 */
export function planifier(
  emps: EtatEmplacement[],
  visible: number,
  occupes: number[], // emplacements à ne pas toucher (celui qui s'efface pendant le fondu)
  enFondu: boolean,
  cible: number,
  avance: number,
  total: number
): Plan {
  const vr = emps[visible].rang;
  let afficher: number | null = null;
  let sautees = 0;
  if (!enFondu && vr !== cible) {
    let meilleur = -1;
    emps.forEach((e, k) => {
      if (k === visible || !e.nette || e.rang === null) return;
      const ok = vr === null || cible < vr ? e.rang === cible : e.rang > vr && e.rang <= cible;
      if (ok && (meilleur < 0 || (emps[meilleur].rang ?? -1) < e.rang)) meilleur = k;
    });
    if (meilleur >= 0) {
      afficher = meilleur;
      const nr = emps[meilleur].rang!;
      if (vr !== null && nr > vr) sautees = nr - vr - 1;
    }
  }
  const vis = afficher ?? visible;
  const voulus: number[] = [];
  for (let r = cible; r <= Math.min(total - 1, cible + avance); r++) if (r !== emps[vis].rang) voulus.push(r);
  const tenus = new Set(emps.map((e) => e.rang));
  const libres = emps
    .map((e, k) => ({ e, k }))
    .filter(({ e, k }) => k !== vis && k !== visible && !occupes.includes(k) && (e.rang === null || !voulus.includes(e.rang)))
    .sort((a, b) => (a.e.rang ?? -1) - (b.e.rang ?? -1));
  // L'ancien visible devient libre dès qu'on bascule (il s'efface pendant le fondu : on ne le touche pas).
  const charger: Plan['charger'] = [];
  for (const r of voulus) {
    if (tenus.has(r)) continue;
    const l = libres.shift();
    if (!l) break;
    charger.push({ emplacement: l.k, rang: r });
  }
  return { afficher, charger, sautees };
}
