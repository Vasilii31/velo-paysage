// Construction de la bibliothèque de cols (spec 0.4, § 2), pays par pays.
//
//   npx tsx outils/bibliotheque/construire.ts --pays FR,BE [--duree-max 320]
//
// Sources : OpenStreetMap (cols sur une route, lieux habités), itinéraires OSRM (profil voiture :
// routes goudronnées), relief Copernicus GLO-30, métadonnées Street View (gratuites) si la variable
// d'environnement GOOGLE_MAPS_KEY est définie. Reprise possible : chaque col traité est noté dans
// outils/bibliotheque/donnees/<PAYS>.json, qui est enregistré régulièrement.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Relief } from './relief';
import { distance, reechantillonner, type LatLng } from '../../src/lib/geo';
import { candidatsParDirection, memeVersant, type Lieu } from '../../src/lib/recherche';
import { photoAcceptable, type MetaPano } from '../../src/lib/preparation';
import {
  analyserMontee,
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
}
export interface DonneesPays {
  pays: string;
  maj: string;
  termine: boolean;
  cols: Record<string, ColTraite>;
}

// --- Réglages du calcul
const RAYON_M = 25_000; // villages de départ cherchés autour du col
const CANDIDATS_MAX = 6; // itinéraires calculés par col (un par direction)
const LONGUEUR_MAX_M = 40_000;
const PAS_M = 50;
const OSRM = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/';
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];
const AGENT = 'velo-paysage-bibliotheque/0.4 (usage personnel, une requete par seconde)';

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

// --- Versants d'un col

export async function versantsDuCol(
  col: { lat: number; lng: number; alt: number },
  villages: Lieu[],
  lieux: Lieu[],
  relief: Relief,
  cle: string | undefined
): Promise<VersantBiblio[]> {
  const proches = villages.filter((v) => distance(col, v) <= RAYON_M);
  for (const v of proches) if (v.altitude === undefined) v.altitude = Math.round(await relief.altitude(v.lat, v.lng));
  const sommet: Lieu = { nom: '', detail: '', lat: col.lat, lng: col.lng, altitude: col.alt };
  const candidats = candidatsParDirection(sommet, proches, CANDIDATS_MAX, 150);
  const trouves: { v: VersantBiblio; trace: LatLng[] }[] = [];
  for (const c of candidats) {
    const route = await itineraire(c, col);
    if (!route || distance(route[route.length - 1], col) > 300) continue;
    const ech = reechantillonner(route, PAS_M);
    if (ech[ech.length - 1].d > LONGUEUR_MAX_M * 1.5) continue;
    const alt = await relief.altitudes(ech.map((e) => e.p));
    const a = analyserMontee(alt, PAS_M);
    if (!garderVersant(a) || a.longueur_m > LONGUEUR_MAX_M) continue;
    const trace = ech.slice(a.debut).map((e) => e.p);
    const pied = trace[0];
    const nomPied = plusProche(pied, lieux);
    const versant: VersantBiblio = {
      depart: nomPied && distance(nomPied, pied) < 3000 ? nomPied.nom : c.nom,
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
    const doublon = trouves.findIndex((t) => memeVersant(t.trace, trace));
    if (doublon >= 0) {
      if (versant.denivele_m > trouves[doublon].v.denivele_m) trouves[doublon] = { v: versant, trace };
      continue;
    }
    trouves.push({ v: versant, trace });
  }
  const res: VersantBiblio[] = [];
  for (const t of trouves) {
    if (cle) {
      const pts = reechantillonner(t.trace, PAS_CONTROLE_SV_M).map((e) => e.p);
      t.v.couverture = Math.round((await couverture(pts, cle)) * 100) / 100;
      if (t.v.couverture < COUVERTURE_MIN) continue;
    }
    res.push(t.v);
  }
  return res.sort((a, b) => b.denivele_m - a.denivele_m);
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

async function lieuxGeofabrik(pays: string): Promise<NoeudOsm[] | null> {
  // Lieux déjà extraits (cache du workflow) : évite de retélécharger l'extrait du pays.
  const cache = join(dirname(fileURLToPath(import.meta.url)), 'cache', `${pays}-lieux.geojsonseq`);
  if (existsSync(cache)) {
    console.log(`${pays} : lieux repris du cache`);
    return lireLieuxGeojson(readFileSync(cache, 'utf8'));
  }
  if (!osmiumDisponible()) return null;
  try {
    const index = await (await fetch('https://download.geofabrik.de/index-v1-nogeom.json')).json();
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
    const texte = readFileSync(sortie, 'utf8');
    mkdirSync(dirname(cache), { recursive: true });
    writeFileSync(cache, texte);
    return lireLieuxGeojson(texte);
  } catch (e) {
    console.warn(`${pays} : extrait Geofabrik indisponible (${String(e)}), secours par Overpass`);
    return null;
  }
}

const enLieu = (n: NoeudOsm): Lieu => ({ nom: n.tags!.name, detail: n.tags!.place ?? '', lat: n.lat, lng: n.lon });

async function construirePays(pays: string, relief: Relief, cle: string | undefined, finAu: number): Promise<boolean> {
  const donnees = lireDonnees(pays);
  if (donnees.termine) {
    console.log(`${pays} : déjà terminé`);
    return cle ? completerCouverture(donnees, cle, finAu) : true;
  }
  console.log(`${pays} : cols sur une route…`);
  const cols = await overpass(requeteCols(pays));
  console.log(`${pays} : ${cols.length} cols. Lieux habités…`);
  let noeudsLieux = (await lieuxGeofabrik(pays)) ?? [];
  if (!noeudsLieux.length) {
    const dalles = dallesAutour(cols.filter((n) => !donnees.cols[`n${n.id}`]));
    console.log(`${pays} : lieux par Overpass (${dalles.length} dalles)…`);
    const vus = new Set<number>();
    for (const d of dalles) {
      if (Date.now() > finAu) break;
      const [la, lo] = d.split(',').map(Number);
      for (const n of await lieuxDeDalle(la, lo)) if (!vus.has(n.id) && vus.add(n.id)) noeudsLieux.push(n);
    }
  }
  const lieux = noeudsLieux.map(enLieu);
  const villages = noeudsLieux.filter((n) => n.tags!.place !== 'hamlet').map(enLieu);
  console.log(`${pays} : ${lieux.length} lieux, dont ${villages.length} villages et villes`);

  let faits = 0;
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
    try {
      const versants = await versantsDuCol({ lat: n.lat, lng: n.lon, alt }, villages, lieux, relief, cle);
      donnees.cols[id] = { nom: n.tags?.['name:fr'] ?? n.tags!.name, lat: n.lat, lng: n.lon, alt, versants };
    } catch (e) {
      console.warn(`${pays} ${id} : ${String(e)}`);
      continue;
    }
    if (++faits % 25 === 0) {
      ecrireDonnees(donnees);
      const gardes = Object.values(donnees.cols).filter((c) => c.versants.length).length;
      console.log(`${pays} : ${Object.keys(donnees.cols).length}/${cols.length} cols traités, ${gardes} gardés`);
    }
  }
  donnees.termine = true;
  ecrireDonnees(donnees);
  console.log(`${pays} : terminé`);
  return true;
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
  for (const p of pays) {
    const fini = await construirePays(p, relief, cle, finAu);
    if (!fini) break;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
