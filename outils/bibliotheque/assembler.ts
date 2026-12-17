// Assemble les données des pays en fichiers statiques pour l'app (spec 0.4, § 2) :
//   public/bibliotheque/index.json        tous les cols gardés (au moins un versant)
//   public/bibliotheque/tuiles/<lat>_<lng>.json   versants des cols (tracés simplifiés), par dalle de 1° × 1°
//   public/bibliotheque/versants/<lat>_<lng>.json tracés complets des versants, par col, regroupés par dalle (spec 0.7, § 5.1 ;
//                                                 regroupés pour rester sous la limite de 20 000 fichiers de Cloudflare)
// Les départs restent dans outils/bibliotheque/donnees (spec 0.7, § 5.2) : l'app ne les reçoit plus.
//
//   npx tsx outils/bibliotheque/assembler.ts

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleTuile, decoderPolyligne, encoderPolyligne, simplifierTrace, VERSION_BIBLIOTHEQUE, type IndexBibliotheque, type LigneIndex, type TuileBibliotheque } from '../../src/lib/bibliotheque';
import type { DonneesPays } from './construire';

const ICI = dirname(fileURLToPath(import.meta.url));
const DONNEES = join(ICI, 'donnees');
const SORTIE = join(ICI, '..', '..', 'public', 'bibliotheque');

export function assembler(liste: DonneesPays[]): {
  index: IndexBibliotheque;
  tuiles: Record<string, TuileBibliotheque>;
  traces: Record<string, Record<string, string[]>>;
} {
  const cols: LigneIndex[] = [];
  const tuiles: Record<string, TuileBibliotheque> = {};
  const traces: Record<string, Record<string, string[]>> = {};
  const vus = new Set<string>();
  for (const d of liste) {
    for (const [id, c] of Object.entries(d.cols)) {
      if (!c.versants.length || vus.has(id)) continue; // un col frontalier n'est gardé qu'une fois
      vus.add(id);
      const diff = Math.max(...c.versants.map((v) => v.fiets));
      const long = Math.max(...c.versants.map((v) => v.longueur_m));
      cols.push([id, c.nom, +c.lat.toFixed(5), +c.lng.toFixed(5), c.alt, d.pays, diff, c.versants.length, long]);
      (traces[cleTuile(c)] ??= {})[id] = c.versants.map((v) => v.trace);
      const legers = c.versants.map((v) => ({ ...v, trace: encoderPolyligne(simplifierTrace(decoderPolyligne(v.trace))) }));
      (tuiles[cleTuile(c)] ??= {})[id] = { v: legers };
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
    tuiles,
    traces
  };
}

function principal() {
  const liste = existsSync(DONNEES)
    ? readdirSync(DONNEES)
        .filter((f) => f.endsWith('.json'))
        .map((f) => JSON.parse(readFileSync(join(DONNEES, f), 'utf8')) as DonneesPays)
    : [];
  const { index, tuiles, traces } = assembler(liste);
  rmSync(SORTIE, { recursive: true, force: true });
  mkdirSync(join(SORTIE, 'tuiles'), { recursive: true });
  mkdirSync(join(SORTIE, 'versants'), { recursive: true });
  writeFileSync(join(SORTIE, 'index.json'), JSON.stringify(index));
  for (const [cle, t] of Object.entries(tuiles)) writeFileSync(join(SORTIE, 'tuiles', `${cle}.json`), JSON.stringify(t));
  for (const [cle, t] of Object.entries(traces)) writeFileSync(join(SORTIE, 'versants', `${cle}.json`), JSON.stringify(t));
  console.log(`${index.cols.length} cols, ${Object.keys(tuiles).length} dalles, pays : ${index.pays.join(', ') || 'aucun'}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) principal();
