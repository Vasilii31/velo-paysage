// Suggestion du jour (spec 0.8, § 4), lancée chaque nuit par .github/workflows/suggestion.yml :
// un col tiré au sort (au moins deux versants, pas proposé depuis 30 jours), une montée et une descente
// par deux versants différents, 20 à 60 km, montée moyenne à dure. Le parcours est préparé (photos
// comprises) puis écrit en base D1, créateur « Suggestion du jour ».
//
//   GOOGLE_MAPS_KEY=… CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… npx tsx outils/suggestion/suggerer.ts

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classeDifficulte, decoderPolyligne, type VersantBiblio } from '../../src/lib/bibliotheque';
import { preparerDepuisVersants, type TronconVersant } from '../../src/lib/preparation';
import type { Parcours } from '../../src/lib/parcours';
import { CREATEUR_SUGGESTION, SCHEMA, decouper, difficulteParcours } from '../../src/lib/partage';
import { regionDepuisAdresse } from '../../src/lib/recherche';
import { nomsVersants } from '../../src/lib/departs';
import type { DonneesPays } from '../bibliotheque/construire';

const ICI = dirname(fileURLToPath(import.meta.url));
const DONNEES = join(ICI, '..', 'bibliotheque', 'donnees');
const BASE_D1 = '94ef15fa-dcca-4481-aa8f-7b103d162b09';
const JOURS_SANS_REPETITION = 30;
const ESSAIS_MAX = 20;
const LONGUEUR_MIN_M = 20_000;
const LONGUEUR_MAX_M = 60_000;
const DIFFICULTES = new Set(['Moyen', 'Difficile']);

// --- Base D1 par l'API de Cloudflare --------------------------------------------

async function requete<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const compte = process.env.CLOUDFLARE_ACCOUNT_ID;
  const jeton = process.env.CLOUDFLARE_API_TOKEN;
  const rep = await fetch(`https://api.cloudflare.com/client/v4/accounts/${compte}/d1/database/${BASE_D1}/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params })
  });
  const json = (await rep.json()) as { success: boolean; errors?: { message: string }[]; result?: { results: T[] }[] };
  if (!rep.ok || !json.success) throw new Error(`D1 : ${json.errors?.map((e) => e.message).join(', ') || rep.status}`);
  return json.result?.[0]?.results ?? [];
}

// --- Choix du col et des versants ------------------------------------------------

export interface Choix {
  montee: number;
  descente: number;
}

/** Combinaisons montée / descente qui conviennent : versants différents, 20 à 60 km, montée moyenne à dure. */
export function combinaisons(versants: Pick<VersantBiblio, 'longueur_m' | 'fiets'>[]): Choix[] {
  const res: Choix[] = [];
  versants.forEach((m, i) => {
    if (!DIFFICULTES.has(classeDifficulte(m.fiets))) return;
    versants.forEach((d, j) => {
      if (i === j) return;
      const l = m.longueur_m + d.longueur_m;
      if (l >= LONGUEUR_MIN_M && l <= LONGUEUR_MAX_M) res.push({ montee: i, descente: j });
    });
  });
  return res;
}

const auHasard = <T>(l: T[]): T => l[Math.floor(Math.random() * l.length)];

/** Date du jour à Paris (AAAA-MM-JJ). */
export function aujourdhuiParis(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

async function region(p: { lat: number; lng: number }): Promise<string | null> {
  try {
    const rep = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${p.lat}&lon=${p.lng}&format=jsonv2&zoom=8&addressdetails=1`,
      { headers: { 'Accept-Language': 'fr', 'User-Agent': 'velo-paysage-suggestion/1.0 (github.com/Vasilii31/velo-paysage)' } }
    );
    const json = (await rep.json()) as { address?: Record<string, string> };
    return regionDepuisAdresse(json.address ?? {});
  } catch {
    return null;
  }
}

async function principal() {
  const cle = process.env.GOOGLE_MAPS_KEY;
  if (!cle) throw new Error('GOOGLE_MAPS_KEY absente');
  if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID) throw new Error('Secrets Cloudflare absents');

  for (const s of SCHEMA) await requete(s);
  const jour = aujourdhuiParis();
  const deja = await requete(`SELECT id FROM parcours WHERE suggestion = ?`, [jour]);
  if (deja.length) {
    console.log(`Suggestion du ${jour} déjà faite`);
    return;
  }
  const depuis = aujourdhuiParis(new Date(Date.now() - JOURS_SANS_REPETITION * 86400e3));
  const recents = new Set(
    (await requete<{ col_id: string }>(`SELECT col_id FROM parcours WHERE suggestion IS NOT NULL AND suggestion >= ?`, [depuis])).map((r) => r.col_id)
  );

  const cols: DonneesPays['cols'] = {};
  for (const f of readdirSync(DONNEES).filter((x) => x.endsWith('.json'))) {
    Object.assign(cols, (JSON.parse(readFileSync(join(DONNEES, f), 'utf8')) as DonneesPays).cols);
  }
  const candidats = Object.entries(cols).filter(([id, c]) => c.versants.length >= 2 && !recents.has(id) && combinaisons(c.versants).length);
  console.log(`${candidats.length} cols possibles`);

  for (let essai = 1; essai <= ESSAIS_MAX; essai++) {
    const [colId, c] = auHasard(candidats);
    const { montee, descente } = auHasard(combinaisons(c.versants));
    const noms = nomsVersants(c.versants.map((v) => v.depart));
    const troncon = (i: number, sens: 'montee' | 'descente'): TronconVersant => ({
      trace: decoderPolyligne(c.versants[i].trace),
      profil: c.versants[i].profil,
      sens
    });
    const id = `suggestion-${jour}`;
    const sous_titre = `montée par ${noms[montee]}, descente par ${noms[descente]}`;
    console.log(`Essai ${essai} : ${c.nom}, ${sous_titre}`);
    try {
      const p = await preparerDepuisVersants({ id, nom: c.nom, sous_titre }, [troncon(montee, 'montee'), troncon(descente, 'descente')], cle, (_e, fait, total) => {
        if (fait % 1000 === 0) console.log(`  photos ${fait}/${total}`);
      });
      const complet: Parcours = { ...p, colId, aller_retour: false };
      const sansPhoto = complet.points.filter((x) => !x.pano).length / complet.points.length;
      if (sansPhoto > 0.3) {
        console.log(`  ${Math.round(sansPhoto * 100)} % sans photo : autre tirage`);
        continue;
      }
      const morceaux = decouper(JSON.stringify(complet));
      await requete(`DELETE FROM parcours_contenu WHERE id = ?`, [id]);
      for (let n = 0; n < morceaux.length; n++) {
        await requete(`INSERT INTO parcours_contenu (id, n, texte) VALUES (?, ?, ?)`, [id, n, morceaux[n]]);
      }
      await requete(
        `INSERT OR REPLACE INTO parcours (id, type, nom, sous_titre, region, difficulte, longueur_m, denivele_m, createur, cree_le,
           suggestion, col_id, vignette, morceaux) VALUES (?, 'col', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          complet.nom,
          sous_titre,
          await region(c.versants[montee].pied),
          difficulteParcours(complet.points),
          Math.round(complet.longueur_m),
          Math.round(complet.denivele_positif_m),
          CREATEUR_SUGGESTION,
          new Date().toISOString(),
          jour,
          colId,
          complet.vignette ? JSON.stringify({ pano: complet.vignette.pano, cap: complet.vignette.cap }) : null,
          morceaux.length
        ]
      );
      console.log(`Suggestion du ${jour} : ${c.nom}, ${(complet.longueur_m / 1000).toFixed(1)} km, ${complet.denivele_positif_m} m`);
      return;
    } catch (e) {
      console.log(`  échec : ${e instanceof Error ? e.message : e}`);
    }
  }
  throw new Error(`Aucune suggestion après ${ESSAIS_MAX} essais`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
