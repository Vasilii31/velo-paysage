// Parcours livrés avec l'app (spec 0.7, § 6) : générés avec le même code que l'app, depuis les versants
// de la bibliothèque, et écrits dans public/parcours. L'app les ajoute à « Mes parcours » au premier lancement.
//
//   GOOGLE_MAPS_KEY=… npx tsx outils/parcours/livrer.ts
//
// La liste est dans outils/parcours/liste.json : { col (id de la bibliothèque), montee, descente? } par nom de versant.
// Un parcours déjà livré n'est pas refait (supprimer son fichier pour le refaire).

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decoderPolyligne } from '../../src/lib/bibliotheque';
import { preparerDepuisVersants, type TronconVersant } from '../../src/lib/preparation';
import type { Parcours } from '../../src/lib/parcours';
import type { DonneesPays } from '../bibliotheque/construire';

const ICI = dirname(fileURLToPath(import.meta.url));
const DONNEES = join(ICI, '..', 'bibliotheque', 'donnees');
const SORTIE = join(ICI, '..', '..', 'public', 'parcours');

interface Demande {
  col: string;
  montee: string;
  descente?: string;
}

/** Entrée de public/parcours/index.json : de quoi les lister sans tout charger. */
export interface ParcoursLivre {
  id: string;
  nom: string;
  sous_titre: string;
}

export const idLivre = (d: Demande) =>
  `livre-${d.col}-${[d.montee, d.descente].filter(Boolean).join('-')}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9-]+/g, '-')
    .toLowerCase();

async function principal() {
  const cle = process.env.GOOGLE_MAPS_KEY;
  if (!cle) throw new Error('GOOGLE_MAPS_KEY absente');
  const liste = JSON.parse(readFileSync(join(ICI, 'liste.json'), 'utf8')) as Demande[];
  const cols: DonneesPays['cols'] = {};
  for (const f of readdirSync(DONNEES).filter((x) => x.endsWith('.json'))) {
    Object.assign(cols, (JSON.parse(readFileSync(join(DONNEES, f), 'utf8')) as DonneesPays).cols);
  }
  mkdirSync(SORTIE, { recursive: true });
  const index: ParcoursLivre[] = [];
  for (const d of liste) {
    const c = cols[d.col];
    if (!c) throw new Error(`Col ${d.col} absent de la bibliothèque`);
    const versant = (nom: string) => {
      const v = c.versants.find((x) => x.depart === nom);
      if (!v) throw new Error(`${c.nom} : pas de versant de ${nom} (versants : ${c.versants.map((x) => x.depart).join(', ')})`);
      return v;
    };
    const troncon = (nom: string, sens: 'montee' | 'descente'): TronconVersant => {
      const v = versant(nom);
      return { trace: decoderPolyligne(v.trace), profil: v.profil, sens };
    };
    const id = idLivre(d);
    const sous_titre = d.descente ? `montée par ${d.montee}, descente par ${d.descente}` : `montée par ${d.montee}`;
    index.push({ id, nom: c.nom, sous_titre });
    const fichier = join(SORTIE, `${id}.json`);
    if (existsSync(fichier)) {
      console.log(`${c.nom}, ${sous_titre} : déjà livré`);
      continue;
    }
    const debut = Date.now();
    const p = await preparerDepuisVersants(
      { id, nom: c.nom, sous_titre },
      [troncon(d.montee, 'montee'), ...(d.descente ? [troncon(d.descente, 'descente')] : [])],
      cle,
      (_e, fait, total) => {
        if (fait % 500 === 0) console.log(`  ${fait}/${total}`);
      }
    );
    const complet: Parcours = { ...p, colId: d.col, aller_retour: false };
    writeFileSync(fichier, JSON.stringify(complet));
    const sans = complet.points.filter((x) => !x.pano).length / complet.points.length;
    console.log(
      `${c.nom}, ${sous_titre} : ${(complet.longueur_m / 1000).toFixed(1)} km, ${complet.denivele_positif_m} m, ` +
        `${Math.round(sans * 100)} % sans photo, ${Math.round((Date.now() - debut) / 1000)} s`
    );
  }
  writeFileSync(join(SORTIE, 'index.json'), JSON.stringify(index));
  console.log(`${index.length} parcours livrés`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
