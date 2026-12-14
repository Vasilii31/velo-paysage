// Assemble les données des pays en fichiers statiques pour l'app (spec 0.4, § 2) :
//   public/bibliotheque/index.json        tous les cols gardés (au moins un versant)
//   public/bibliotheque/tuiles/<lat>_<lng>.json   versants et départs des cols, par dalle de 1° × 1°
//
//   npx tsx outils/bibliotheque/assembler.ts

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleTuile, VERSION_BIBLIOTHEQUE, type IndexBibliotheque, type LigneIndex, type TuileBibliotheque } from '../../src/lib/bibliotheque';
import type { DonneesPays } from './construire';

const ICI = dirname(fileURLToPath(import.meta.url));
const DONNEES = join(ICI, 'donnees');
const SORTIE = join(ICI, '..', '..', 'public', 'bibliotheque');

export function assembler(liste: DonneesPays[]): { index: IndexBibliotheque; tuiles: Record<string, TuileBibliotheque> } {
  const cols: LigneIndex[] = [];
  const tuiles: Record<string, TuileBibliotheque> = {};
  const vus = new Set<string>();
  for (const d of liste) {
    for (const [id, c] of Object.entries(d.cols)) {
      if (!c.versants.length || vus.has(id)) continue; // un col frontalier n'est gardé qu'une fois
      vus.add(id);
      const diff = Math.max(...c.versants.map((v) => v.fiets));
      const long = Math.max(...c.versants.map((v) => v.longueur_m));
      cols.push([id, c.nom, +c.lat.toFixed(5), +c.lng.toFixed(5), c.alt, d.pays, diff, c.versants.length, long]);
      (tuiles[cleTuile(c)] ??= {})[id] = c.departs?.length ? { v: c.versants, d: c.departs } : { v: c.versants };
    }
  }
  cols.sort((a, b) => a[0].localeCompare(b[0]));
  return {
    index: {
      version: VERSION_BIBLIOTHEQUE,
      genere_le: new Date().toISOString(),
      pays: liste.map((d) => d.pays).sort(),
      cols
    },
    tuiles
  };
}

function principal() {
  const liste = existsSync(DONNEES)
    ? readdirSync(DONNEES)
        .filter((f) => f.endsWith('.json'))
        .map((f) => JSON.parse(readFileSync(join(DONNEES, f), 'utf8')) as DonneesPays)
    : [];
  const { index, tuiles } = assembler(liste);
  rmSync(SORTIE, { recursive: true, force: true });
  mkdirSync(join(SORTIE, 'tuiles'), { recursive: true });
  writeFileSync(join(SORTIE, 'index.json'), JSON.stringify(index));
  for (const [cle, t] of Object.entries(tuiles)) writeFileSync(join(SORTIE, 'tuiles', `${cle}.json`), JSON.stringify(t));
  console.log(`${index.cols.length} cols, ${Object.keys(tuiles).length} dalles, pays : ${index.pays.join(', ') || 'aucun'}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) principal();
