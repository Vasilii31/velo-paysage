// Noms et fichiers CSV : outils communs de la bibliothèque (contrôle, recensement).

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

export function lireCsv(texte: string): Record<string, string>[] {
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

