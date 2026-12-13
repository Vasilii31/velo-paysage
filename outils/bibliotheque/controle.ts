// Contrôle de couverture : compare la bibliothèque au recensement de cols-cyclisme (liste de contrôle,
// non reprise dans l'app). Rapprochement par nom normalisé et altitude (± 60 m).
//
//   npx tsx outils/bibliotheque/controle.ts /chemin/cols-cyclisme-montees.csv [rapport.md]

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lireDonnees } from './construire';

const PAYS: Record<string, string> = { France: 'FR', Espagne: 'ES', Italie: 'IT', Suisse: 'CH', Belgique: 'BE' };

export function normaliserNom(n: string): string {
  return n
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`-]/g, ' ')
    .replace(/\b(col|colle|collet|pas|passo|puerto|port|alto|cote|cima|cime|pass|passe|du|de|des|la|le|les|d|l|del|della|di|dei|el)\b/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function lireCsv(texte: string): Record<string, string>[] {
  const lignes = texte.trim().split(/\r?\n/);
  const champs = (l: string) => {
    const res: string[] = [];
    let cur = '';
    let q = false;
    for (const c of l) {
      if (c === '"') q = !q;
      else if (c === ',' && !q) {
        res.push(cur);
        cur = '';
      } else cur += c;
    }
    res.push(cur);
    return res;
  };
  const tete = champs(lignes[0]);
  return lignes.slice(1).map((l) => Object.fromEntries(champs(l).map((v, i) => [tete[i], v])));
}

function principal() {
  const [csv, rapport] = process.argv.slice(2);
  const montees = lireCsv(readFileSync(csv, 'utf8')).filter((m) => !m.vtt);
  const cols = new Map<string, { nom: string; alt: number; pays: string }>();
  for (const m of montees) cols.set(`${m.pays}|${m.col}`, { nom: m.col, alt: +m.altitude, pays: m.pays });
  const lignes: string[] = ['# Contrôle de couverture de la bibliothèque', ''];
  const manquants: string[] = [];
  for (const [nomPays, code] of Object.entries(PAYS)) {
    const d = lireDonnees(code);
    const biblio = Object.values(d.cols).filter((c) => c.versants.length);
    const tous = Object.values(d.cols);
    const index = (liste: typeof tous) => {
      const m = new Map<string, number[]>();
      for (const c of liste) (m.get(normaliserNom(c.nom)) ?? m.set(normaliserNom(c.nom), []).get(normaliserNom(c.nom))!).push(c.alt);
      return m;
    };
    const iBiblio = index(biblio);
    const iTous = index(tous);
    const reference = [...cols.values()].filter((c) => c.pays === nomPays);
    let dansBiblio = 0;
    let osmSansVersant = 0;
    for (const c of reference) {
      const n = normaliserNom(c.nom);
      const proche = (alts?: number[]) => !!alts?.some((a) => Math.abs(a - c.alt) <= 60);
      if (proche(iBiblio.get(n))) dansBiblio++;
      else if (proche(iTous.get(n))) osmSansVersant++;
      else manquants.push(`- ${nomPays} : ${c.nom} (${c.alt} m)`);
    }
    lignes.push(
      `## ${nomPays}`,
      '',
      d.cols && Object.keys(d.cols).length
        ? `${reference.length} cols goudronnés au recensement : ${dansBiblio} dans la bibliothèque (${Math.round((dansBiblio / Math.max(1, reference.length)) * 100)} %), ${osmSansVersant} trouvés dans OpenStreetMap mais sans versant gardé, ${reference.length - dansBiblio - osmSansVersant} introuvables par leur nom. Bibliothèque : ${biblio.length} cols.`
        : 'Pays pas encore construit.',
      ''
    );
  }
  lignes.push('## Cols du recensement introuvables', '', ...manquants.slice(0, 2000));
  const texte = lignes.join('\n');
  if (rapport) writeFileSync(rapport, texte);
  console.log(lignes.slice(0, 30).join('\n'));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) principal();
