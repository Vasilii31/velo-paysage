import { describe, expect, it } from 'vitest';
import {
  analyserMontee,
  classeDifficulte,
  cleTuile,
  decoderPolyligne,
  encoderPolyligne,
  fiets,
  garderVersant,
  ligneVersCol
} from '../src/lib/bibliotheque';
import { assembler } from '../outils/bibliotheque/assembler';
import { normaliserNom } from '../outils/bibliotheque/controle';
import { nomDalle } from '../outils/bibliotheque/relief';
import { requeteCols } from '../outils/bibliotheque/construire';

describe('bibliothèque', () => {
  it('indice FIETS et classes (Ventoux par Bédoin : 21,5 km, 1 610 m, sommet 1 910 m)', () => {
    const f = fiets(1610, 21500, 1910);
    expect(f).toBeCloseTo(13, 0);
    expect(classeDifficulte(f)).toBe('Très difficile');
    expect(classeDifficulte(fiets(643, 12400, 1171))).toBe('Moyen'); // Ballon d'Alsace par Malvaux : 3,5
    expect(classeDifficulte(fiets(200, 4000, 500))).toBe('Facile');
  });
  it('polyligne encodée : aller-retour fidèle', () => {
    const pts = [
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 }
    ];
    expect(encoderPolyligne(pts)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decoderPolyligne(encoderPolyligne(pts))).toEqual(pts);
  });
  it('trouve le pied : le point le plus bas avant le sommet', () => {
    // 2 km de descente depuis le village (600 → 500 m), puis 5 km à 8 % (500 → 900 m)
    const alt = [
      ...Array.from({ length: 41 }, (_, i) => 600 - i * 2.5),
      ...Array.from({ length: 100 }, (_, i) => 500 + (i + 1) * 4)
    ];
    const a = analyserMontee(alt, 50);
    expect(a.debut).toBeGreaterThanOrEqual(38);
    expect(a.debut).toBeLessThanOrEqual(42);
    expect(a.longueur_m).toBeGreaterThan(4800);
    expect(a.denivele_m).toBeGreaterThan(380);
    expect(a.pente_moyenne).toBeCloseTo(8, 0);
    expect(a.pente_max).toBeCloseTo(8, 0);
    expect(garderVersant(a)).toBe(true);
    expect(garderVersant({ longueur_m: 2500, denivele_m: 300 })).toBe(false);
  });
  it('dalles de relief et tuiles', () => {
    expect(nomDalle(47.82, 6.83)).toBe('Copernicus_DSM_COG_10_N47_00_E006_00_DEM');
    expect(nomDalle(-33.9, -70.1)).toBe('Copernicus_DSM_COG_10_S34_00_W071_00_DEM');
    expect(cleTuile({ lat: 42.9, lng: -0.3 })).toBe('42_-1');
  });
  it('assemble l’index et les tuiles, sans les cols sans versant ni les doublons frontaliers', () => {
    const v = { depart: 'Malvaux', pied: { lat: 47.7, lng: 6.8 }, alt_pied: 530, longueur_m: 12400, denivele_m: 643, pente_moyenne: 5.2, pente_max: 7.2, fiets: 3.5, trace: '', profil: [], couverture: 1 };
    const { index, tuiles } = assembler([
      { pays: 'FR', maj: '', termine: true, cols: { n1: { nom: "Ballon d'Alsace", lat: 47.82, lng: 6.83, alt: 1171, versants: [v] }, n2: { nom: 'Sans route', lat: 45, lng: 6, alt: 900, versants: [] } } },
      { pays: 'CH', maj: '', termine: false, cols: { n1: { nom: "Ballon d'Alsace", lat: 47.82, lng: 6.83, alt: 1171, versants: [v] } } }
    ]);
    expect(index.cols).toHaveLength(1);
    expect(ligneVersCol(index.cols[0])).toMatchObject({ id: "n1", pays: "FR", difficulte: 3.5, versants: 1, longueur_max_m: 12400 });
    expect(Object.keys(tuiles)).toEqual(['47_6']);
  });
  it('contrôle : noms rapprochés malgré les articles et les accents', () => {
    expect(normaliserNom('Col du Galibier')).toBe(normaliserNom('Galibier'));
    expect(normaliserNom("Col d'Aspin")).toBe('aspin');
    expect(normaliserNom('Passo dello Stelvio')).toBe('dello stelvio');
  });
  it('requête OpenStreetMap : cols nommés sur une route goudronnée du pays', () => {
    const q = requeteCols('FR');
    expect(q).toContain('area["ISO3166-1"="FR"]');
    expect(q).toContain('node.p(w.w)');
  });
});

import {
  approcheVoulue,
  choisirCandidats,
  ecartRelatif,
  longueur,
  passeParLeCol,
  pointsDePassage,
  totalSortie
} from '../src/lib/composition';

describe('composition de la sortie', () => {
  it('approche voulue : 70 km avec une montée de 12 km', () => {
    expect(approcheVoulue(70000, 12000, false)).toBe(58000);
    expect(approcheVoulue(70000, 12000, true)).toBe(23000); // 2 × (23 + 12) = 70
    expect(totalSortie(23000, 12000, true)).toBe(70000);
    expect(ecartRelatif(77000, 70000)).toBeCloseTo(0.1);
  });
  it('villages candidats : à vol d’oiseau entre 55 et 95 % de l’approche, un par direction', () => {
    const pied = { lat: 45, lng: 6 };
    const a = (dLat: number, dLng: number, nom: string) => ({ nom, detail: '', lat: 45 + dLat, lng: 6 + dLng });
    const lieux = [
      a(0.09, 0, 'Nord 10 km'), // 10 km : trop près pour 20 km d'approche (< 11 km)
      a(0.135, 0, 'Nord 15 km'),
      a(0.14, 0, 'Nord 15,5 km'),
      a(-0.135, 0, 'Sud 15 km'),
      a(0, 0.3, 'Est 23 km') // trop loin (> 19 km)
    ];
    const c = choisirCandidats(pied, lieux, 20000);
    expect(c.map((l) => l.nom).sort()).toEqual(['Nord 15 km', 'Sud 15 km']);
  });
  it('points de passage tous les 2 km, et approche qui passe par le col', () => {
    const trace = Array.from({ length: 101 }, (_, i) => ({ lat: 45 + i * 0.0009, lng: 6 })); // ≈ 10 km
    expect(longueur(trace)).toBeCloseTo(10007, -2);
    expect(pointsDePassage(trace)).toHaveLength(5);
    expect(passeParLeCol(trace, { lat: 45.045, lng: 6.002 })).toBe(true);
    expect(passeParLeCol(trace, { lat: 45.045, lng: 6.02 })).toBe(false);
  });
});

import { dallesAutour } from '../outils/bibliotheque/construire';
describe('construction', () => {
  it('dalles de lieux autour des cols, voisines comprises près d’un bord', () => {
    expect(dallesAutour([{ lat: 45.5, lon: 6.5 }]).sort()).toEqual(['45,6']);
    expect(dallesAutour([{ lat: 45.1, lon: 6.5 }]).sort()).toEqual(['44,6', '45,6']);
  });
});

import { lireLieuxGeojson } from '../outils/bibliotheque/construire';
describe('lieux depuis l’extrait OpenStreetMap', () => {
  it('lit la sortie geojsonseq d’osmium', () => {
    const t = '\x1e{"type":"Feature","geometry":{"type":"Point","coordinates":[6.83,47.7]},"properties":{"@id":"n123","name":"Malvaux","place":"hamlet"}}\n\x1e{"type":"Feature","geometry":{"type":"Point","coordinates":[1,2]},"properties":{"place":"village"}}\n';
    expect(lireLieuxGeojson(t)).toEqual([{ id: 123, lat: 47.7, lon: 6.83, tags: { '@id': 'n123', name: 'Malvaux', place: 'hamlet' } }]);
  });
});

import { altitudeSurProfil, CacheAltitudes } from '../src/lib/altitudes';
import { obtenirAltitudes } from '../src/lib/preparation';
import { partage } from '../src/lib/composition';

describe('altitudes connues (spec 0.5, R5)', () => {
  const trace = Array.from({ length: 11 }, (_, i) => ({ lat: 45 + i * 0.0009, lng: 6 })); // ≈ 1 km vers le nord
  const profil = { trace, altitudes: [100, 120, 140, 160, 180, 200], pas_m: 200 };
  it('lit l\'altitude sur le profil d\'une montée, rien loin de la trace', () => {
    expect(altitudeSurProfil({ lat: 45 + 5 * 0.0009, lng: 6.0001 }, profil)).toBeCloseTo(150, 0);
    expect(altitudeSurProfil({ lat: 45.5, lng: 6 }, profil)).toBeNull();
  });
  it('le cache rend une altitude obtenue à moins de 25 m', () => {
    const memoire = new Map<string, string>();
    const st = { getItem: (k: string) => memoire.get(k) ?? null, setItem: (k: string, v: string) => void memoire.set(k, v) };
    new CacheAltitudes(st).ajouter([{ lat: 45, lng: 6 }], [321]);
    const relu = new CacheAltitudes(st);
    expect(relu.chercher({ lat: 45.0001, lng: 6 })).toBe(321);
    expect(relu.chercher({ lat: 45.001, lng: 6 })).toBeNull();
  });
  it('ne demande à Open-Meteo que les altitudes inconnues, une tous les 100 m', async () => {
    const pts = Array.from({ length: 301 }, (_, i) => ({ lat: 45 + i * 0.00009, lng: 6 })); // 3 km, un point tous les 10 m
    const demandes: number[] = [];
    const ancien = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      const n = new URL(url).searchParams.get('latitude')!.split(',').length;
      demandes.push(n);
      return { ok: true, status: 200, json: async () => ({ elevation: Array(n).fill(500) }) };
    }) as never;
    try {
      const alt = await obtenirAltitudes(pts, undefined, [profil], null);
      expect(alt.length).toBe(301);
      expect(alt[50]).toBeCloseTo(150, 0); // sur la montée connue
      expect(demandes.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(21); // 31 points tous les 100 m, dont ~11 connus
    } finally {
      globalThis.fetch = ancien;
    }
  });
});

describe('retour par une autre route (spec 0.5, R3)', () => {
  it('mesure la part d\'une trace qui suit une autre', () => {
    const a = Array.from({ length: 21 }, (_, i) => ({ lat: 45 + i * 0.0009, lng: 6 }));
    const b = Array.from({ length: 21 }, (_, i) => ({ lat: 45 + i * 0.0009, lng: i < 10 ? 6 : 6.01 }));
    expect(partage(a, a)).toBeCloseTo(1);
    expect(partage(b, a)).toBeGreaterThan(0.3);
    expect(partage(b, a)).toBeLessThan(0.6);
  });
});
