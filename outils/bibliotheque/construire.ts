// Construction de la bibliothèque de cols (spec 0.4, § 2 ; spec 0.6, § 2), pays par pays.
//
//   npx tsx outils/bibliotheque/construire.ts --pays FR,BE [--duree-max 320]
//
// Sources : OpenStreetMap (cols sur une route, lieux habités), itinéraires OSRM (profil voiture :
// routes goudronnées), relief Copernicus GLO-30, métadonnées Street View (gratuites) si la variable
// d'environnement GOOGLE_MAPS_KEY est définie. Reprise possible : chaque col traité est noté dans
// outils/bibliotheque/donnees/<PAYS>.json, qui est enregistré régulièrement.

import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Relief } from './relief';
import { cap, distance, reechantillonner, type LatLng } from '../../src/lib/geo';
import { memeVersant, type Lieu } from '../../src/lib/recherche';
import {
  compacter,
  departDeMatrice,
  DEPARTS_MAX,
  matriceDistances,
  RAYON_DEPARTS_M,
  type Depart,
  type DepartCompact
} from '../../src/lib/departs';
import { lireCsv, normaliserNom } from './texte';
import { photoAcceptable, type MetaPano } from '../../src/lib/preparation';
import {
  analyserMontee,
  versantSansFondDeVallee,
  versantPassePlusHaut,
  COUVERTURE_MIN,
  decoderPolyligne,
  encoderPolyligne,
  fiets,
  garderVersant,
  PAS_CONTROLE_SV_M,
  plusProche,
  type VersantBiblio
} from '../../src/lib/bibliotheque';

const ICI = dirname(fileURLToPath(import.meta.url));
export const DOSSIER_DONNEES = join(ICI, 'donnees');

export interface ColTraite {
  nom: string;
  lat: number;
  lng: number;
  alt: number;
  versants: VersantBiblio[];
  departs?: DepartCompact[]; // spec 0.6, § 2.1
  ecartes?: Ecarte[]; // versants écartés et pourquoi (construction seulement)
  v6?: number | boolean; // version des règles de la 0.6 appliquées (VERSION_COL)
  r7?: number; // version de la retouche 0.7 appliquée (VERSION_RETOUCHE)
}
export interface DonneesPays {
  pays: string;
  maj: string;
  termine: boolean;
  cols: Record<string, ColTraite>;
}

// --- Réglages du calcul
const RAYON_M = 25_000; // villages de départ de montée cherchés autour du col
const LONGUEUR_MAX_M = 40_000;
const PAS_M = 50;
const OSRM = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/';
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];
const AGENT = 'velo-paysage-bibliotheque/0.6 (usage personnel, une requete par seconde)';

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- OpenStreetMap

interface NoeudOsm {
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}

async function overpass(requete: string, tours = 3): Promise<NoeudOsm[]> {
  let derniere: unknown;
  for (let tour = 0; tour < tours; tour++) {
    for (const serveur of OVERPASS) {
      try {
        const rep = await fetch(serveur, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': AGENT },
          body: 'data=' + encodeURIComponent(requete),
          signal: AbortSignal.timeout(400_000)
        });
        if (!rep.ok) throw new Error(`${serveur} : ${rep.status}`);
        const texte = await rep.text();
        try {
          return (JSON.parse(texte).elements ?? []) as NoeudOsm[];
        } catch {
          // Overpass répond parfois en XML (délai dépassé, mémoire, trop de requêtes)
          const remarque = /<remark>([^<]*)<\/remark>|<p>([^<]*)<\/p>/i.exec(texte);
          throw new Error(`${serveur} : réponse illisible ${(remarque?.[1] ?? remarque?.[2] ?? texte.slice(0, 120)).trim()}`);
        }
      } catch (e) {
        derniere = e;
        console.warn('Overpass :', String(e));
        await attendre(10_000);
      }
    }
  }
  throw derniere;
}

const ROUTES = 'trunk|primary|secondary|tertiary|unclassified|residential|road|living_street';
const NON_GOUDRONNE = 'gravel|unpaved|dirt|ground|grass|sand|compacted|fine_gravel|pebblestone|mud|rock|earth';

export function requeteCols(pays: string): string {
  return `[out:json][timeout:1100];
area["ISO3166-1"="${pays}"][admin_level=2]->.a;
(node[mountain_pass=yes][name](area.a);node[natural=saddle][name](area.a);)->.p;
way(bn.p)[highway~"^(${ROUTES})$"][surface!~"^(${NON_GOUDRONNE})$"]->.w;
node.p(w.w);
out body;`;
}

/** Lieux habités d'une dalle de 1° × 1° (frontières comprises : un col frontalier a des villages des deux côtés). */
export function requeteLieux(lat: number, lng: number, taille = 1): string {
  return `[out:json][timeout:300];
node[place~"^(city|town|village|hamlet)$"][name](${lat},${lng},${lat + taille},${lng + taille});
out body;`;
}

/** Lieux d'une dalle ; si Overpass n'y arrive pas, on la coupe en quatre (jusqu'à 1/4 de degré). */
async function lieuxDeDalle(lat: number, lng: number, taille = 1): Promise<NoeudOsm[]> {
  try {
    await attendre(1500); // ménager les serveurs publics
    return await overpass(requeteLieux(lat, lng, taille), taille > 0.25 ? 1 : 3);
  } catch (e) {
    if (taille <= 0.25) {
      console.warn(`Lieux introuvables pour ${lat},${lng} (${taille}°) : ${String(e)}`);
      return [];
    }
    const t = taille / 2;
    const res: NoeudOsm[] = [];
    for (const [a, b] of [[0, 0], [0, t], [t, 0], [t, t]]) res.push(...(await lieuxDeDalle(lat + a, lng + b, t)));
    return res;
  }
}

/** Dalles de 1° × 1° touchées par le rayon de recherche autour des cols. */
export function dallesAutour(cols: { lat: number; lon: number }[], rayonM = RAYON_M): string[] {
  const res = new Set<string>();
  for (const c of cols) {
    const dLat = rayonM / 111_000;
    const dLng = rayonM / (111_000 * Math.cos((c.lat * Math.PI) / 180));
    for (let la = Math.floor(c.lat - dLat); la <= Math.floor(c.lat + dLat); la++)
      for (let lo = Math.floor(c.lon - dLng); lo <= Math.floor(c.lon + dLng); lo++) res.add(`${la},${lo}`);
  }
  return [...res];
}

// --- Itinéraires (au plus une requête par seconde)

let derniereOsrm = 0;
async function itineraire(de: LatLng, a: LatLng): Promise<LatLng[] | null> {
  const url = `${OSRM}${de.lng.toFixed(6)},${de.lat.toFixed(6)};${a.lng.toFixed(6)},${a.lat.toFixed(6)}?overview=full&geometries=geojson`;
  for (let essai = 0; essai < 4; essai++) {
    const pause = derniereOsrm + 1100 - Date.now();
    if (pause > 0) await attendre(pause);
    derniereOsrm = Date.now();
    try {
      const rep = await fetch(url, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(60_000) });
      if (rep.status === 429 || rep.status >= 500) throw new Error(String(rep.status));
      if (!rep.ok) return null;
      const ligne: [number, number][] | undefined = (await rep.json())?.routes?.[0]?.geometry?.coordinates;
      return ligne?.length ? ligne.map(([lng, lat]) => ({ lat, lng })) : null;
    } catch {
      await attendre(5000 * (essai + 1));
    }
  }
  return null;
}

// --- Street View : part du parcours couverte par des photos Google

async function couverture(points: LatLng[], cle: string): Promise<number> {
  let ok = 0;
  const lots = 8;
  for (let i = 0; i < points.length; i += lots) {
    const res = await Promise.all(
      points.slice(i, i + lots).map(async (p) => {
        const url = `https://maps.googleapis.com/maps/api/streetview/metadata?location=${p.lat},${p.lng}&radius=20&source=outdoor&key=${cle}`;
        for (let essai = 0; essai < 3; essai++) {
          try {
            const rep = await fetch(url, { signal: AbortSignal.timeout(20_000) });
            if (rep.ok) return photoAcceptable((await rep.json()) as MetaPano, p);
          } catch {
            /* on réessaie */
          }
          await attendre(1000 * (essai + 1));
        }
        return false;
      })
    );
    ok += res.filter(Boolean).length;
  }
  return points.length ? ok / points.length : 0;
}

// --- Versants d'un col (spec 0.4, § 2 ; spec 0.6, § 2.4 et § 2.5)

/** Lieu de la construction : son rang (ville 4, bourg 3, village 2, hameau 1) et sa population. */
export interface LieuB extends Lieu {
  rang: number;
  pop: number;
}
const RANGS: Record<string, number> = { city: 4, town: 3, village: 2, hamlet: 1 };
export const rangLieu = (place: string | undefined) => RANGS[place ?? ''] ?? 0;

export interface Ecarte {
  depart: string;
  raison: string;
}

const PAR_SECTEUR = 3; // départs de montée essayés par direction (0.4 : 1)
const PRES_D_UN_VERSANT_M = 800; // un village aussi près d'un versant connu donnerait le même
const NOM_PRES_MONTEE_M = 1000;
const NOM_PRES_PIED_M = 5000;
const SECTEURS_DEPARTS = 8;
const secteurDe = (col: LatLng, p: LatLng) => Math.floor(((cap(col, p) + 360 / SECTEURS_DEPARTS / 2) % 360) / (360 / SECTEURS_DEPARTS));

/** Plus petite distance d'un point à une trace (points pris tous les ~200 m). */
function distanceTrace(p: LatLng, trace: LatLng[], pas = 4): number {
  let d = Infinity;
  for (let i = 0; i < trace.length; i += pas) d = Math.min(d, distance(p, trace[i]));
  return Math.min(d, distance(p, trace[trace.length - 1]));
}

/**
 * Nom d'un versant : la plus grande localité (ville, puis bourg, puis village) à moins de 1 km de la montée
 * ou à moins de 5 km de son pied. Aucun lieu-dit ni hameau : null s'il n'y a pas de village.
 */
export function nomVersant(trace: LatLng[], lieux: LieuB[]): string | null {
  if (!trace.length) return null;
  const pied = trace[0];
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const p of trace) {
    minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, p.lng); maxLng = Math.max(maxLng, p.lng);
  }
  const m = 0.06; // ≈ 5 km
  let best: { l: LieuB; d: number } | null = null;
  for (const l of lieux) {
    if (l.rang < 2 || l.lat < minLat - m || l.lat > maxLat + m || l.lng < minLng - m * 1.5 || l.lng > maxLng + m * 1.5) continue;
    const dPied = distance(l, pied);
    if (dPied > NOM_PRES_PIED_M && distanceTrace(l, trace) > NOM_PRES_MONTEE_M) continue;
    if (
      !best ||
      l.rang > best.l.rang ||
      (l.rang === best.l.rang && (l.pop > best.l.pop || (l.pop === best.l.pop && dPied < best.d)))
    )
      best = { l, d: dPied };
  }
  return best?.l.nom ?? null;
}

/** Un village plus loin du col qu'un pied connu, dans la même direction (± 20°), redonnerait sans doute ce versant. */
export function plusLoinDansLaMemeVallee(col: LatLng, c: LatLng, pied: LatLng): boolean {
  const ecart = Math.abs(((cap(col, c) - cap(col, pied) + 540) % 360) - 180);
  return ecart <= 20 && distance(col, c) > distance(col, pied);
}

/** Départs de montée à essayer : les 3 plus proches villages par direction, au moins 150 m plus bas. */
export function candidatsMontee(sommet: Lieu, villages: Lieu[], parSecteur = PAR_SECTEUR): Lieu[] {
  const alt = sommet.altitude ?? -Infinity;
  const tries = villages
    .filter((v) => v.altitude !== undefined && alt - v.altitude >= 150)
    .sort((a, b) => distance(sommet, a) - distance(sommet, b));
  const parS = new Map<number, number>();
  const res: Lieu[] = [];
  for (const v of tries) {
    const s = secteurDe(sommet, v);
    if ((parS.get(s) ?? 0) >= parSecteur) continue;
    parS.set(s, (parS.get(s) ?? 0) + 1);
    res.push(v);
  }
  return res;
}

/** Départs cités par le recensement pour ce col, retrouvés parmi les lieux et les cols connus (à 40 km au plus). */
export function departsRecensement(
  col: { nom: string; lat: number; lng: number; alt: number },
  recensement: { col: string; depart: string; altitude: string }[],
  lieuxEtCols: Lieu[]
): Lieu[] {
  const nCol = normaliserNom(col.nom);
  const res: Lieu[] = [];
  for (const r of recensement) {
    if (normaliserNom(r.col) !== nCol || Math.abs(+r.altitude - col.alt) > 60) continue;
    const nDep = normaliserNom(r.depart);
    let best: Lieu | null = null;
    for (const l of lieuxEtCols) {
      if (normaliserNom(l.nom) !== nDep) continue;
      const d = distance(col, l);
      if (d < 500 || d > 40_000) continue;
      if (!best || d < distance(col, best)) best = l;
    }
    if (best && !res.includes(best)) res.push(best);
  }
  return res;
}

export async function versantsDuCol(
  col: { lat: number; lng: number; alt: number },
  villages: LieuB[],
  lieux: LieuB[],
  relief: Relief,
  cle: string | undefined,
  existants: VersantBiblio[] = [],
  autresDeparts: Lieu[] = []
): Promise<{ versants: VersantBiblio[]; ecartes: Ecarte[] }> {
  const proches = villages.filter((v) => distance(col, v) <= RAYON_M);
  for (const v of proches) if (v.altitude === undefined) v.altitude = Math.round(await relief.altitude(v.lat, v.lng));
  const sommet: Lieu = { nom: '', detail: '', lat: col.lat, lng: col.lng, altitude: col.alt };
  const candidats = [...autresDeparts, ...candidatsMontee(sommet, proches)];
  const ecartes: Ecarte[] = [];
  const trouves: { v: VersantBiblio; trace: LatLng[]; nouveau: boolean }[] = existants.map((brut) => {
    const v = versantSansFondDeVallee(brut, col.alt);
    return { v, trace: decoderPolyligne(v.trace), nouveau: false };
  });
  for (const c of candidats) {
    if (trouves.some((t) => distanceTrace(c, t.trace) < PRES_D_UN_VERSANT_M || plusLoinDansLaMemeVallee(col, c, t.v.pied))) continue;
    const route = await itineraire(c, col);
    if (!route) {
      ecartes.push({ depart: c.nom, raison: 'route introuvable' });
      continue;
    }
    if (distance(route[route.length - 1], col) > 300) {
      ecartes.push({ depart: c.nom, raison: 'la route ne va pas au col' });
      continue;
    }
    const ech = reechantillonner(route, PAS_M);
    if (ech[ech.length - 1].d > LONGUEUR_MAX_M * 1.5) {
      ecartes.push({ depart: c.nom, raison: 'trop long' });
      continue;
    }
    const alt = await relief.altitudes(ech.map((e) => e.p));
    const a = analyserMontee(alt, PAS_M);
    if (a.longueur_m > LONGUEUR_MAX_M) {
      ecartes.push({ depart: c.nom, raison: 'trop long' });
      continue;
    }
    if (!garderVersant(a)) {
      ecartes.push({ depart: c.nom, raison: 'trop peu de montée' });
      continue;
    }
    const trace = ech.slice(a.debut).map((e) => e.p);
    const pied = trace[0];
    const brut: VersantBiblio = {
      depart: c.nom,
      pied: { lat: +pied.lat.toFixed(5), lng: +pied.lng.toFixed(5) },
      alt_pied: Math.round(alt[a.debut]),
      longueur_m: a.longueur_m,
      denivele_m: a.denivele_m,
      pente_moyenne: a.pente_moyenne,
      pente_max: a.pente_max,
      fiets: fiets(a.denivele_m, a.longueur_m, col.alt),
      trace: encoderPolyligne(trace),
      profil: alt.slice(a.debut).filter((_, i) => i % 4 === 0).map(Math.round),
      couverture: null
    };
    // Le pied est au début de la vraie pente, pas au fond de la vallée (spec 0.6, T4).
    const versant = versantSansFondDeVallee(brut, col.alt);
    const traceV = versant === brut ? trace : decoderPolyligne(versant.trace);
    const doublon = trouves.findIndex((t) => memeVersant(t.trace, traceV));
    if (doublon >= 0) {
      ecartes.push({ depart: c.nom, raison: 'doublon' });
      const t = trouves[doublon];
      if (t.nouveau && versant.denivele_m > t.v.denivele_m) trouves[doublon] = { v: versant, trace: traceV, nouveau: true };
      continue;
    }
    trouves.push({ v: versant, trace: traceV, nouveau: true });
  }
  const versants: VersantBiblio[] = [];
  for (const t of trouves) {
    if (t.nouveau && cle) {
      const pts = reechantillonner(t.trace, PAS_CONTROLE_SV_M).map((e) => e.p);
      t.v.couverture = Math.round((await couverture(pts, cle)) * 100) / 100;
      if (t.v.couverture < COUVERTURE_MIN) {
        ecartes.push({ depart: t.v.depart, raison: 'photos insuffisantes' });
        continue;
      }
    }
    // Nom du versant (spec 0.6, § 2.5) ; à défaut, le lieu le plus proche du pied comme en 0.4.
    const nom = nomVersant(t.trace, lieux);
    const proche = plusProche(t.trace[0], lieux);
    t.v.depart = nom ?? (proche && distance(proche, t.trace[0]) < 3000 ? proche.nom : t.v.depart);
    versants.push(t.v);
  }
  return { versants: versants.sort((a, b) => b.denivele_m - a.denivele_m), ecartes };
}

// --- Retouche 0.7 (Retours 0.7, R2) : sans nouvel itinéraire

/** Version de la retouche des versants (1 : pied réel, versants plus hauts que le col, doublons, homonymes ; 17/12). */
export const VERSION_RETOUCHE = 1;

const DIRECTIONS = ['le nord', 'le nord-est', "l'est", 'le sud-est', 'le sud', 'le sud-ouest', "l'ouest", 'le nord-ouest'];

/**
 * Noms distincts : chaque versant prend le nom de sa localité (nomVersant). Quand deux versants ont le même nom,
 * celui dont le pied est le plus près de cette localité le garde ; les autres deviennent « X par Y », Y étant
 * le lieu (même un hameau) le plus important sur leur montée, à défaut « X par le nord »…
 */
export function nommerVersants(col: LatLng, versants: { v: VersantBiblio; trace: LatLng[] }[], lieux: LieuB[]): void {
  for (const t of versants) {
    const nom = nomVersant(t.trace, lieux);
    const proche = plusProche(t.trace[0], lieux);
    t.v.depart = nom ?? (proche && distance(proche, t.trace[0]) < 3000 ? proche.nom : t.v.depart);
  }
  const parNom = new Map<string, { v: VersantBiblio; trace: LatLng[] }[]>();
  for (const t of versants) parNom.set(t.v.depart, [...(parNom.get(t.v.depart) ?? []), t]);
  const pris = new Set(versants.map((t) => t.v.depart));
  for (const [nom, groupe] of parNom) {
    if (groupe.length < 2) continue;
    const lieu = lieux.find((l) => l.nom === nom && distance(l, groupe[0].trace[0]) < 50_000);
    const dLieu = (t: { trace: LatLng[] }) => (lieu ? distance(lieu, t.trace[0]) : 0);
    const tries = [...groupe].sort((a, b) => dLieu(a) - dLieu(b));
    for (const t of tries.slice(1)) {
      let via: LieuB | null = null;
      for (const l of lieux) {
        if (l.rang < 1 || l.nom === nom || pris.has(l.nom)) continue;
        if (distance(l, col) < 300 || distanceTrace(l, t.trace) > 500) continue;
        if (!via || l.rang > via.rang || (l.rang === via.rang && distance(l, t.trace[0]) < distance(via, t.trace[0]))) via = l;
      }
      if (via) pris.add(via.nom);
      t.v.depart = `${nom} par ${via ? via.nom : DIRECTIONS[Math.round(cap(col, t.trace[0]) / 45) % 8]}`;
    }
  }
}

/** Applique les règles 0.7 aux versants déjà calculés d'un col : aucun appel réseau. */
export function retoucherCol(c: ColTraite, lieux: LieuB[]): void {
  const gardes: { v: VersantBiblio; trace: LatLng[] }[] = [];
  const ecartes = c.ecartes ?? [];
  for (const brut of [...c.versants].sort((a, b) => b.denivele_m - a.denivele_m)) {
    const v = versantSansFondDeVallee(brut, c.alt);
    if (versantPassePlusHaut(v)) {
      ecartes.push({ depart: v.depart, raison: 'passe plus haut que le col' });
      continue;
    }
    const trace = decoderPolyligne(v.trace);
    if (gardes.some((g) => memeVersant(g.trace, trace))) {
      ecartes.push({ depart: v.depart, raison: 'doublon' });
      continue;
    }
    gardes.push({ v, trace });
  }
  nommerVersants(c, gardes, lieux);
  c.versants = gardes.map((g) => g.v);
  c.ecartes = ecartes;
  c.r7 = VERSION_RETOUCHE;
}

// --- Départs préchargés autour d'un col (spec 0.6, § 2.1)

/** Version des règles de traitement d'un col (2 : pied au début de la pente, 15/12). */
export const VERSION_COL = 2;
const POOL_MAX = 60;

/** Garde d'abord les plus proches de chaque direction (jusqu'à `parSecteur`), puis les plus importants. */
function repartir<T extends LieuB>(col: LatLng, liste: T[], cle: (x: T) => number, max: number, parSecteur: number): T[] {
  const tries = [...liste].sort((a, b) => cle(a) - cle(b));
  const res: T[] = [];
  const parS = new Map<number, number>();
  for (const l of tries) {
    const s = secteurDe(col, l);
    if ((parS.get(s) ?? 0) >= parSecteur) continue;
    parS.set(s, (parS.get(s) ?? 0) + 1);
    res.push(l);
    if (res.length >= max) return res;
  }
  const reste = tries
    .filter((l) => !res.includes(l))
    .sort((a, b) => b.rang - a.rang || b.pop - a.pop || cle(a) - cle(b));
  return [...res, ...reste].slice(0, max);
}

let derniereTable = 0;
async function tableOsrm(points: LatLng[]): Promise<(number | null)[][] | null> {
  for (let essai = 0; essai < 4; essai++) {
    const pause = Math.max(derniereOsrm, derniereTable) + 1100 - Date.now();
    if (pause > 0) await attendre(pause);
    derniereTable = Date.now();
    try {
      return await matriceDistances(points, 'velo', (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(90_000) }), {
        'User-Agent': AGENT
      });
    } catch (e) {
      if (essai === 3) console.warn('Matrice de distances :', String(e));
      await attendre(5000 * (essai + 1));
    }
  }
  return null;
}

/** Matrice complète, en morceaux si le serveur refuse une grande matrice. */
async function matrice(col: LatLng, pieds: LatLng[], pool: LatLng[]): Promise<{ m: (number | null)[][] | null; pool: LatLng[] }> {
  const base = [col, ...pieds];
  const entiere = await tableOsrm([...base, ...pool]);
  if (entiere) return { m: entiere, pool };
  // Morceaux de 20 lieux : on reconstitue une matrice base + pool (les distances entre lieux ne servent pas).
  const n = base.length + pool.length;
  const m: (number | null)[][] = Array.from({ length: n }, () => Array<number | null>(n).fill(null));
  let ok = false;
  for (let k = 0; k < pool.length; k += 20) {
    const morceau = pool.slice(k, k + 20);
    const t = await tableOsrm([...base, ...morceau]);
    if (!t) continue;
    ok = true;
    const idx = (i: number) => (i < base.length ? i : base.length + k + (i - base.length));
    for (let i = 0; i < t.length; i++) for (let j = 0; j < t.length; j++) m[idx(i)][idx(j)] = t[i][j];
  }
  return { m: ok ? m : null, pool };
}

export async function departsDuCol(col: LatLng, versants: VersantBiblio[], villages: LieuB[]): Promise<DepartCompact[] | null> {
  if (!versants.length) return [];
  const pieds = versants.map((v) => v.pied);
  const candidats = villages.filter(
    (l) =>
      l.rang >= 2 &&
      pieds.some((p) => distance(p, l) <= RAYON_DEPARTS_M) &&
      !pieds.some((p) => distance(p, l) < 300) &&
      distance(col, l) > 300
  );
  const pres = (l: LieuB) => Math.min(...pieds.map((p) => distance(p, l)));
  const pool = repartir(col, candidats, pres, POOL_MAX, 3);
  const { m } = await matrice(col, pieds, pool);
  if (!m) return null;
  const iPieds = pieds.map((_, k) => k + 1);
  const departs: { l: LieuB; d: Depart }[] = [];
  pool.forEach((l, k) => {
    const d = departDeMatrice(l.nom, l, m, 1 + pieds.length + k, 0, iPieds);
    const proche = Math.min(...d.aller_m.map((x) => (x === null ? Infinity : x)));
    if (proche <= RAYON_DEPARTS_M) departs.push({ l, d });
  });
  const routeMin = new Map(departs.map((x) => [x.l, Math.min(...x.d.aller_m.map((a) => a ?? Infinity))]));
  const gardes = repartir(col, departs.map((x) => x.l), (l) => routeMin.get(l)!, DEPARTS_MAX, 2);
  const auPied = versants.map((v, k) => compacter(departDeMatrice(v.depart, v.pied, m, k + 1, 0, iPieds, k)));
  return [...auPied, ...gardes.map((l) => compacter(departs.find((x) => x.l === l)!.d))];
}

// --- Un pays

export function lireDonnees(pays: string): DonneesPays {
  const f = join(DOSSIER_DONNEES, `${pays}.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8')) as DonneesPays;
  return { pays, maj: '', termine: false, cols: {} };
}

function ecrireDonnees(d: DonneesPays) {
  mkdirSync(DOSSIER_DONNEES, { recursive: true });
  d.maj = new Date().toISOString();
  writeFileSync(join(DOSSIER_DONNEES, `${d.pays}.json`), JSON.stringify(d));
}

// --- Lieux habités par l'extrait OpenStreetMap du pays (Geofabrik + osmium) : bien plus fiable
// que des centaines de requêtes Overpass. Les requêtes par dalles restent le secours.

function osmiumDisponible(): boolean {
  try {
    execFileSync('osmium', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Lit une sortie « geojsonseq » d'osmium : un point par ligne. */
export function lireLieuxGeojson(texte: string): NoeudOsm[] {
  const res: NoeudOsm[] = [];
  for (const brut of texte.split('\n')) {
    const ligne = brut.replace(/^\x1e/, '').trim();
    if (!ligne) continue;
    try {
      const f = JSON.parse(ligne);
      const [lon, lat] = f.geometry?.coordinates ?? [];
      const id = Number(String(f.properties?.['@id'] ?? f.id ?? '').replace(/\D/g, ''));
      if (typeof lat === 'number' && f.properties?.name) res.push({ id, lat, lon, tags: f.properties });
    } catch {
      /* ligne illisible */
    }
  }
  return res;
}

/** Lieux obtenus par Overpass : gardés dans le cache du workflow comme ceux de Geofabrik. */
function ecrireCacheLieux(pays: string, noeuds: NoeudOsm[]) {
  const cache = join(ICI, 'cache', `${pays}-lieux.geojsonseq`);
  mkdirSync(dirname(cache), { recursive: true });
  const lignes = noeuds.map((n) =>
    JSON.stringify({ type: 'Feature', geometry: { type: 'Point', coordinates: [n.lon, n.lat] }, properties: { ...n.tags, '@id': `n${n.id}` } })
  );
  writeFileSync(cache, lignes.join('\n') + '\n');
}

async function lieuxGeofabrik(pays: string): Promise<NoeudOsm[] | null> {
  // Lieux déjà extraits (cache du workflow) : évite de retélécharger l'extrait du pays.
  const cache = join(dirname(fileURLToPath(import.meta.url)), 'cache', `${pays}-lieux.geojsonseq`);
  if (existsSync(cache)) {
    console.log(`${pays} : lieux repris du cache`);
    return lireLieuxGeojson(readFileSync(cache, 'utf8'));
  }
  if (!osmiumDisponible()) return null;
  try {
    // curl plutôt que fetch : fetch échoue parfois vers Geofabrik depuis les machines de GitHub.
    const index = JSON.parse(
      execFileSync('curl', ['-sfL', '--retry', '3', 'https://download.geofabrik.de/index-v1-nogeom.json'], { encoding: 'utf8', maxBuffer: 64 << 20 })
    );
    const f = (index.features as { properties: Record<string, unknown> & { urls?: { pbf?: string } } }[]).find(
      (x) => (x.properties['iso3166-1:alpha2'] as string[] | undefined)?.includes(pays) && x.properties.urls?.pbf
    );
    if (!f) return null;
    const dossier = tmpdir();
    const pbf = join(dossier, `${pays}.osm.pbf`);
    const lieux = join(dossier, `${pays}-lieux.osm.pbf`);
    const sortie = join(dossier, `${pays}-lieux.geojsonseq`);
    console.log(`${pays} : téléchargement de l'extrait ${f.properties.urls!.pbf}`);
    execFileSync('curl', ['-sfL', '--retry', '3', '-o', pbf, f.properties.urls!.pbf!], { stdio: 'inherit' });
    execFileSync('osmium', ['tags-filter', pbf, 'n/place=city,town,village,hamlet', '-o', lieux, '--overwrite']);
    execFileSync('osmium', ['export', lieux, '-f', 'geojsonseq', '-a', 'id', '-o', sortie, '--overwrite']);
    rmSync(pbf, { force: true }); // place disque : les extraits des voisins sont gros
    const texte = readFileSync(sortie, 'utf8');
    mkdirSync(dirname(cache), { recursive: true });
    writeFileSync(cache, texte);
    return lireLieuxGeojson(texte);
  } catch (e) {
    console.warn(`${pays} : extrait Geofabrik indisponible (${String(e)}), secours par Overpass`);
    return null;
  }
}

export const enLieu = (n: NoeudOsm): LieuB => ({
  nom: n.tags!.name,
  detail: n.tags!.place ?? '',
  lat: n.lat,
  lng: n.lon,
  rang: rangLieu(n.tags!.place),
  pop: parseInt((n.tags!.population ?? '').replace(/\D/g, ''), 10) || 0
});

/** Pays voisins dont les villages servent aux cols frontaliers (spec 0.6, § 2.3). */
export const VOISINS: Record<string, string[]> = {
  FR: ['ES', 'AD', 'IT', 'CH', 'DE', 'BE', 'LU', 'MC'],
  ES: ['FR', 'AD', 'PT'],
  AD: ['FR', 'ES'],
  IT: ['FR', 'CH', 'AT', 'SI', 'SM'],
  CH: ['FR', 'IT', 'AT', 'DE', 'LI'],
  AT: ['DE', 'CH', 'IT', 'SI', 'LI', 'CZ', 'SK', 'HU'],
  SI: ['IT', 'AT', 'HR', 'HU']
};
const PRES_DES_COLS_M = 45_000;

/** Ne garde que les lieux à moins de 45 km d'un col (grille de 0,5°). */
export function lieuxPresDesCols<T extends LatLng>(lieux: T[], cols: LatLng[], rayon = PRES_DES_COLS_M): T[] {
  const cle = (la: number, lo: number) => `${Math.floor(la * 2)},${Math.floor(lo * 2)}`;
  const grille = new Map<string, LatLng[]>();
  for (const c of cols) (grille.get(cle(c.lat, c.lng)) ?? grille.set(cle(c.lat, c.lng), []).get(cle(c.lat, c.lng))!).push(c);
  return lieux.filter((l) => {
    const i = Math.floor(l.lat * 2);
    const j = Math.floor(l.lng * 2);
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) for (const c of grille.get(`${i + a},${j + b}`) ?? []) if (distance(c, l) <= rayon) return true;
    return false;
  });
}

function lireRecensement(pays: string): { col: string; depart: string; altitude: string }[] {
  const nomPays: Record<string, string> = { FR: 'France', ES: 'Espagne', IT: 'Italie', CH: 'Suisse', BE: 'Belgique' };
  const f = join(ICI, 'recensement.csv');
  if (!existsSync(f)) return [];
  return lireCsv(readFileSync(f, 'utf8')).filter((r) => r.pays === nomPays[pays]) as never;
}

/** Calcule (ou recalcule) les versants et les départs d'un col, et le marque comme traité en 0.6. */
async function traiterCol(
  c: ColTraite,
  villages: LieuB[],
  lieux: LieuB[],
  relief: Relief,
  cle: string | undefined,
  recensement: { col: string; depart: string; altitude: string }[],
  lieuxEtCols: Lieu[]
): Promise<void> {
  const autres = departsRecensement(c, recensement, lieuxEtCols);
  const { versants, ecartes } = await versantsDuCol(c, villages, lieux, relief, cle, c.versants, autres);
  c.versants = versants;
  c.ecartes = ecartes;
  const departs = await departsDuCol(c, versants, villages);
  if (departs === null) throw new Error('matrice de distances indisponible');
  c.departs = departs;
  c.v6 = VERSION_COL;
  retoucherCol(c, lieux);
}

async function construirePays(pays: string, relief: Relief, cle: string | undefined, finAu: number): Promise<boolean> {
  const donnees = lireDonnees(pays);
  const aMettreANiveau = () =>
    Object.values(donnees.cols).filter((c) => c.v6 !== VERSION_COL || c.r7 !== VERSION_RETOUCHE).length;
  if (donnees.termine && !aMettreANiveau()) {
    console.log(`${pays} : déjà terminé`);
    return cle ? completerCouverture(donnees, cle, finAu) : true;
  }
  let cols: NoeudOsm[] = [];
  if (!donnees.termine) {
    console.log(`${pays} : cols sur une route…`);
    cols = await overpass(requeteCols(pays));
    console.log(`${pays} : ${cols.length} cols.`);
  }
  const positions: LatLng[] = [...cols.map((n) => ({ lat: n.lat, lng: n.lon })), ...Object.values(donnees.cols)];
  console.log(`${pays} : lieux habités…`);
  let noeudsLieux = (await lieuxGeofabrik(pays)) ?? [];
  if (!noeudsLieux.length) {
    const dalles = dallesAutour(positions.map((p) => ({ lat: p.lat, lon: p.lng })));
    console.log(`${pays} : lieux par Overpass (${dalles.length} dalles)…`);
    const vus = new Set<number>();
    let complet = true;
    for (const d of dalles) {
      if (Date.now() > finAu) {
        complet = false;
        break;
      }
      const [la, lo] = d.split(',').map(Number);
      for (const n of await lieuxDeDalle(la, lo)) if (!vus.has(n.id) && vus.add(n.id)) noeudsLieux.push(n);
    }
    if (complet && noeudsLieux.length) ecrireCacheLieux(pays, noeudsLieux);
  }
  // Villages des pays voisins, pour les cols frontaliers (spec 0.6, § 2.3)
  for (const v of VOISINS[pays] ?? []) {
    const leurs = (await lieuxGeofabrik(v)) ?? [];
    const gardes = lieuxPresDesCols(leurs.map((n) => ({ ...n, lng: n.lon })), positions);
    console.log(`${pays} : ${gardes.length} lieux de ${v} près des cols`);
    noeudsLieux = noeudsLieux.concat(gardes);
  }
  const lieux = noeudsLieux.map(enLieu);
  const villages = lieux.filter((l) => l.rang >= 2);
  const recensement = lireRecensement(pays);
  console.log(`${pays} : ${lieux.length} lieux, dont ${villages.length} villages et villes ; ${recensement.length} montées au recensement`);
  const lieuxEtCols = (): Lieu[] => [
    ...lieux,
    ...Object.values(donnees.cols).map((c) => ({ nom: c.nom, detail: 'col', lat: c.lat, lng: c.lng, altitude: c.alt }))
  ];

  let faits = 0;
  const point = (quoi: string) => {
    if (++faits % 10 === 0) {
      ecrireDonnees(donnees);
      const gardes = Object.values(donnees.cols).filter((c) => c.versants.length).length;
      console.log(`${pays} : ${quoi} ${faits}, ${gardes} cols gardés, ${aMettreANiveau()} à mettre à niveau`);
    }
  };

  if (!donnees.termine) {
    const tous = lieuxEtCols();
    for (const n of cols) {
      const id = `n${n.id}`;
      if (donnees.cols[id]) continue;
      if (Date.now() > finAu) {
        ecrireDonnees(donnees);
        console.log(`${pays} : arrêt (durée maximale), reprise au prochain lancement`);
        return false;
      }
      const ele = parseFloat((n.tags?.ele ?? '').replace(',', '.'));
      const alt = Number.isFinite(ele) && ele > -500 && ele < 9000 ? Math.round(ele) : Math.round(await relief.altitude(n.lat, n.lon));
      const c: ColTraite = { nom: n.tags?.['name:fr'] ?? n.tags!.name, lat: n.lat, lng: n.lon, alt, versants: [] };
      try {
        await traiterCol(c, villages, lieux, relief, cle, recensement, tous);
      } catch (e) {
        console.warn(`${pays} ${id} : ${String(e)}`);
        continue;
      }
      donnees.cols[id] = c;
      point('cols traités');
    }
    donnees.termine = true;
    ecrireDonnees(donnees);
  }

  // Mise à niveau 0.6 des cols déjà calculés : les cols du recensement d'abord.
  const tous = lieuxEtCols();
  const connus = new Set(recensement.map((r) => normaliserNom(r.col)));
  const ordre = Object.entries(donnees.cols)
    .filter(([, c]) => c.v6 !== VERSION_COL)
    .sort(([, a], [, b]) => Number(connus.has(normaliserNom(b.nom))) - Number(connus.has(normaliserNom(a.nom))) || b.alt - a.alt);
  for (const [id, c] of ordre) {
    if (Date.now() > finAu) {
      ecrireDonnees(donnees);
      console.log(`${pays} : arrêt (durée maximale), ${aMettreANiveau()} cols à mettre à niveau au prochain lancement`);
      return false;
    }
    try {
      await traiterCol(c, villages, lieux, relief, cle, recensement, tous);
    } catch (e) {
      console.warn(`${pays} ${id} : ${String(e)}`);
      continue;
    }
    point('cols mis à niveau');
  }
  // Retouche 0.7 des cols déjà à niveau : rapide, sans itinéraire.
  let retouches = 0;
  for (const c of Object.values(donnees.cols)) {
    if (c.v6 !== VERSION_COL || c.r7 === VERSION_RETOUCHE) continue;
    retoucherCol(c, lieux);
    retouches++;
  }
  if (retouches) console.log(`${pays} : ${retouches} cols retouchés (règles 0.7)`);
  ecrireDonnees(donnees);
  rapportEcartes(donnees);
  console.log(`${pays} : terminé`);
  return true;
}

/** Résumé des versants écartés, par raison (spec 0.6, § 2.4). */
function rapportEcartes(d: DonneesPays) {
  const parRaison = new Map<string, number>();
  for (const c of Object.values(d.cols)) for (const e of c.ecartes ?? []) parRaison.set(e.raison, (parRaison.get(e.raison) ?? 0) + 1);
  const versants = Object.values(d.cols).reduce((n, c) => n + c.versants.length, 0);
  const departs = Object.values(d.cols).reduce((n, c) => n + (c.departs?.length ?? 0), 0);
  console.log(`${d.pays} : ${versants} versants, ${departs} départs. Versants écartés :`);
  for (const [r, n] of [...parRaison].sort((a, b) => b[1] - a[1])) console.log(`  ${r} : ${n}`);
}

/** Pays calculé sans clé Google : contrôle la couverture Street View après coup. */
async function completerCouverture(donnees: DonneesPays, cle: string, finAu: number): Promise<boolean> {
  let faits = 0;
  for (const c of Object.values(donnees.cols)) {
    if (!c.versants.some((v) => v.couverture === null)) continue;
    if (Date.now() > finAu) {
      ecrireDonnees(donnees);
      return false;
    }
    for (const v of c.versants) {
      if (v.couverture !== null) continue;
      const pts = reechantillonner(decoderPolyligne(v.trace), PAS_CONTROLE_SV_M).map((e) => e.p);
      v.couverture = Math.round((await couverture(pts, cle)) * 100) / 100;
    }
    c.versants = c.versants.filter((v) => (v.couverture ?? 1) >= COUVERTURE_MIN);
    if (++faits % 50 === 0) {
      ecrireDonnees(donnees);
      console.log(`${donnees.pays} : couverture contrôlée pour ${faits} cols`);
    }
  }
  ecrireDonnees(donnees);
  return true;
}

/** Groupes de pays : l'Europe d'abord, puis les autres pays bien couverts par Street View. */
export const GROUPES: Record<string, string[]> = {
  EUROPE: ('FR,CH,IT,ES,AD,MC,AT,DE,BE,LU,NL,SI,PT,LI,SM,GB,IE,NO,SE,FI,DK,IS,PL,CZ,SK,HU,HR,BA,ME,RS,MK,AL,GR,BG,RO,EE,LV,LT,MT,TR').split(','),
  AUTRES: ('US,CA,MX,GT,CR,CO,EC,PE,BO,CL,AR,UY,BR,ZA,MA,TN,KE,JP,KR,TW,TH,MY,ID,PH,LK,AU,NZ').split(',')
};
GROUPES.MONDE = [...GROUPES.EUROPE, ...GROUPES.AUTRES];

async function principal() {
  const args = process.argv.slice(2);
  const val = (nom: string) => {
    const i = args.indexOf(nom);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const pays = (val('--pays') ?? '')
    .split(',')
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean)
    .flatMap((p) => GROUPES[p] ?? [p]);
  if (!pays.length) throw new Error('Préciser --pays FR,BE…');
  const finAu = Date.now() + Number(val('--duree-max') ?? 320) * 60_000;
  const cle = process.env.GOOGLE_MAPS_KEY || undefined;
  if (!cle) console.warn('Pas de GOOGLE_MAPS_KEY : la couverture Street View ne sera pas contrôlée.');
  const relief = new Relief();
  let toutFini = true;
  for (const p of pays) {
    const fini = await construirePays(p, relief, cle, finAu);
    if (!fini) {
      toutFini = false;
      break;
    }
  }
  // Le workflow relance une passe tant qu'il reste du travail (spec 0.6, § 2.6).
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `suite=${toutFini ? 'non' : 'oui'}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
