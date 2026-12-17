// Lecture de la bibliothèque de cols dans l'app (fichiers statiques de public/bibliotheque).

import {
  cleTuile,
  decoderPolyligne,
  fiets,
  encoderPolyligne,
  entreeTuile,
  ligneVersCol,
  type EntreeTuile,
  type ColBiblio,
  type IndexBibliotheque,
  type TuileBibliotheque,
  type VersantBiblio
} from './bibliotheque';
import { distance } from './geo';
import type { Montee } from './recherche';

const BASE = `${import.meta.env.BASE_URL}bibliotheque/`;

let index: Promise<{ cols: ColBiblio[]; pays: string[] }> | null = null;
const tuiles = new Map<string, Promise<TuileBibliotheque>>();

/** Tous les cols de la bibliothèque (liste vide si elle n'est pas encore construite). */
export function chargerIndex(fetchFn: typeof fetch = fetch): Promise<{ cols: ColBiblio[]; pays: string[] }> {
  index ??= (async () => {
    try {
      const rep = await fetchFn(`${BASE}index.json`);
      if (!rep.ok || !rep.headers.get('content-type')?.includes('json')) return { cols: [], pays: [] };
      const json = (await rep.json()) as IndexBibliotheque;
      return { cols: json.cols.map(ligneVersCol), pays: json.pays };
    } catch {
      return { cols: [], pays: [] };
    }
  })();
  return index;
}

export async function entreeDe(col: ColBiblio, fetchFn: typeof fetch = fetch): Promise<EntreeTuile> {
  const cle = cleTuile(col);
  let t = tuiles.get(cle);
  if (!t) {
    t = fetchFn(`${BASE}tuiles/${cle}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<TuileBibliotheque>) : {}))
      .catch(() => ({}));
    tuiles.set(cle, t);
  }
  return entreeTuile((await t)[col.id]);
}

const traces = new Map<string, Promise<Record<string, string[]> | null>>();

/**
 * Tracés complets (polylignes encodées) des versants d'un col, pour la génération (spec 0.7, § 5.1).
 * null si le fichier manque (col hors bibliothèque) : on garde alors le tracé de la tuile.
 */
export async function tracesCompletes(col: Pick<ColBiblio, 'id' | 'lat' | 'lng'>, fetchFn: typeof fetch = fetch): Promise<string[] | null> {
  const cle = cleTuile(col);
  let t = traces.get(cle);
  if (!t) {
    t = fetchFn(`${BASE}versants/${cle}.json`)
      .then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? (r.json() as Promise<Record<string, string[]>>) : null))
      .catch(() => null);
    traces.set(cle, t);
  }
  return (await t)?.[col.id] ?? null;
}

export async function versantsDe(col: ColBiblio, fetchFn: typeof fetch = fetch): Promise<VersantBiblio[]> {
  return (await entreeDe(col, fetchFn)).v;
}

export function normaliser(t: string): string {
  return t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cols dont le nom contient tous les mots tapés, les plus hauts d'abord. */
export function chercherDansBiblio(cols: ColBiblio[], texte: string, max = 20): ColBiblio[] {
  const mots = normaliser(texte).split(' ').filter(Boolean);
  if (!mots.length) return [];
  return cols
    .filter((c) => {
      const n = normaliser(c.nom);
      return mots.every((m) => n.includes(m));
    })
    .sort((a, b) => b.alt - a.alt)
    .slice(0, max);
}

export interface Filtres {
  pays: string; // '' = tous
  difficulte: string; // '' = toutes, sinon une classe
  longueurMax_km: number; // 0 = sans limite (longueur du plus long versant inconnue dans l'index : filtre à la fiche)
}

/** Versant calculé à la volée (col absent de la bibliothèque) au format de la bibliothèque. */
export function monteeEnVersant(m: Montee): VersantBiblio {
  const prof = m.profil;
  let max = 0;
  for (let i = 2; i < prof.length; i++) {
    const a = prof[i - 2];
    const b = prof[i];
    if (b.d > a.d) max = Math.max(max, ((b.alt - a.alt) / (b.d - a.d)) * 100);
  }
  const altSommet = m.sommet.altitude ?? prof[prof.length - 1]?.alt ?? 0;
  return {
    depart: m.depart.nom,
    pied: { lat: m.depart.lat, lng: m.depart.lng },
    alt_pied: Math.round(prof[0]?.alt ?? 0),
    longueur_m: m.longueur_m,
    denivele_m: m.denivele_m,
    pente_moyenne: m.pente_moyenne,
    pente_max: Math.round(Math.min(12, max) * 10) / 10,
    fiets: fiets(m.denivele_m, m.longueur_m, altSommet),
    trace: encoderPolyligne(m.trace),
    profil: prof.map((p) => Math.round(p.alt)),
    couverture: null
  };
}

/** Profil d'un versant pour le petit graphique : altitudes tous les 200 m. */
export function profilVersant(v: VersantBiblio): { d: number; alt: number }[] {
  const pas = v.profil.length > 1 ? v.longueur_m / (v.profil.length - 1) : 200;
  return v.profil.map((alt, i) => ({ d: i * pas, alt }));
}

export const traceVersant = (v: VersantBiblio) => decoderPolyligne(v.trace);

/** Cols les plus proches d'un point (pour centrer la carte). */
export function colsProches(cols: ColBiblio[], p: { lat: number; lng: number }, max = 5): ColBiblio[] {
  return [...cols].sort((a, b) => distance(a, p) - distance(b, p)).slice(0, max);
}
