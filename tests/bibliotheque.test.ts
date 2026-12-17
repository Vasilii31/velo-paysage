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

import { dureeTexte, longueur, sortieDeVersants } from '../src/lib/composition';
import { REGLAGES_DEFAUT } from '../src/lib/reglages';

describe('sortie de versants (spec 0.7, § 2)', () => {
  const nord = Array.from({ length: 31 }, (_, i) => ({ lat: 45 + i * 0.0009, lng: 6 })); // pied sud → sommet, 3 km
  const sud = Array.from({ length: 21 }, (_, i) => ({ lat: 45.045 - i * 0.0009, lng: 6 })); // pied nord → sommet, 2 km
  const v = (t: { lat: number; lng: number }[]) => ({
    depart: '', pied: t[0], alt_pied: 0, longueur_m: Math.round(longueur(t)), denivele_m: 300,
    pente_moyenne: 6, pente_max: 8, fiets: 2, trace: encoderPolyligne(t), profil: [0, 300], couverture: 1
  });
  it('montée seule : du pied au sommet, la séance s’arrête au sommet', () => {
    const s0 = sortieDeVersants('Col', [v(nord), v(sud)], ['Sud', 'Nord'], 0, null, REGLAGES_DEFAUT);
    expect(s0.titre).toBe('Col : montée par Sud');
    expect(s0.distance_m).toBe(v(nord).longueur_m);
    expect(s0.trace[0]).toEqual(nord[0]);
    expect(s0.duree_s).toBeGreaterThan(0);
  });
  it('montée puis descente par l’autre versant : distance totale, dénivelé de la montée seule', () => {
    const s1 = sortieDeVersants('Col', [v(nord), v(sud)], ['Sud', 'Nord'], 0, 1, REGLAGES_DEFAUT);
    expect(s1.titre).toBe('Col : montée par Sud, descente par Nord');
    expect(s1.distance_m).toBe(v(nord).longueur_m + v(sud).longueur_m);
    expect(s1.denivele_m).toBe(300);
    expect(s1.trace[s1.trace.length - 1]).toEqual(sud[0]); // arrivée au pied de l’autre versant
    expect(dureeTexte(3900)).toBe('1 h 05');
    expect(dureeTexte(2700)).toBe('45 min');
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


import {
  choixDepuis,
  compacter,
  departDeMatrice,
  deplier,
  distanceEtiquette,
  misEnAvant,
  nomsVersants,
  passeParCol,
  RAISON_APPROCHE,
  RAISON_RETOUR,
  RAISON_TROP_LONG,
  RAISON_UN_VERSANT,
  resume,
  type Depart
} from '../src/lib/departs';

// Exemple du Col du Portillon (spec 0.6) : versant 0 = Luchon (15,5 km), versant 1 = Bossost (9,5 km).
const VERSANTS_PORTILLON = [
  { nom: 'Luchon', longueur_m: 15500, denivele_m: 698 },
  { nom: 'Bossost', longueur_m: 9500, denivele_m: 580 }
];
const dep = (aller: number[], retour: number[], xa: boolean[] = [false, false], xr: boolean[] = [false, false]): Depart => ({
  nom: 'X',
  lat: 42.8,
  lng: 0.7,
  pied: null,
  aller_m: aller,
  retour_m: retour,
  approcheParCol: xa,
  retourParCol: xr
});

describe('départs préchargés (spec 0.6)', () => {
  it('une route passe par le col quand elle vaut à peu près A → col → B', () => {
    expect(passeParCol(26000, 9000, 16000)).toBe(true);
    expect(passeParCol(20000, 30000, 16000)).toBe(false);
    expect(passeParCol(null, 9000, 16000)).toBe(false);
  });
  it('départ tiré d’une matrice : distances aux pieds et drapeaux « par le col »', () => {
    // 0 = col, 1 = pied Luchon, 2 = pied Bossost, 3 = Arres de Jos (côté Bossost)
    const m = [
      [0, 15500, 9500, 12000],
      [15500, 0, 25000, 27500],
      [9500, 25000, 0, 6000],
      [12000, 27500, 6000, 0]
    ];
    const d = departDeMatrice('Arres de Jos', { lat: 42.77, lng: 0.72 }, m, 3, 0, [1, 2]);
    expect(d.aller_m).toEqual([27500, 6000]);
    expect(d.approcheParCol).toEqual([true, false]);
    expect(d.retourParCol).toEqual([true, false]);
    expect(deplier(compacter(d))).toEqual(d);
  });
  it('choix d’un village de la vallée : allers-retours et montée-descente, classés par écart', () => {
    const marignac = dep([10000, 20000], [10000, 20000]);
    const { possibles, impossibles } = choixDepuis(marignac, VERSANTS_PORTILLON, 55000);
    expect(possibles.map((c) => [c.titre, c.distance_m])).toEqual([
      ['Montée par Luchon, descente par Bossost', 55000],
      ['Montée par Bossost, descente par Luchon', 55000],
      ['Aller-retour par Luchon', 51000],
      ['Aller-retour par Bossost', 59000]
    ]);
    expect(impossibles).toEqual([]);
    expect(misEnAvant(marignac, VERSANTS_PORTILLON, 55000)).toBe(true);
    expect(distanceEtiquette(marignac, VERSANTS_PORTILLON)).toBe(51000);
  });
  it('Arres de Jos : choix grisés avec leur raison', () => {
    const arres = dep([27500, 6000], [27500, 6000], [true, false], [true, false]);
    const { possibles, impossibles } = choixDepuis(arres, VERSANTS_PORTILLON, 55000);
    expect(possibles.map((c) => c.titre)).toEqual(['Aller-retour par Bossost']);
    expect(impossibles.map((c) => c.raison)).toEqual([RAISON_APPROCHE, RAISON_APPROCHE, RAISON_RETOUR]);
    expect(distanceEtiquette(arres, VERSANTS_PORTILLON)).toBe(31000);
  });
  it('choix trop long, col à un seul versant', () => {
    const loin = dep([60000], [60000]);
    const { possibles, impossibles } = choixDepuis(loin, [VERSANTS_PORTILLON[0]], 30000);
    expect(possibles).toEqual([]);
    expect(impossibles.map((c) => c.raison)).toEqual([RAISON_TROP_LONG, RAISON_UN_VERSANT]);
  });
  it('résumé sous le curseur et noms de versants distincts', () => {
    const marignac = dep([10000, 20000], [10000, 20000]);
    expect(resume([marignac], VERSANTS_PORTILLON, 55000)).toBe('1 départ à ± 10 % de 55 km');
    expect(resume([marignac], VERSANTS_PORTILLON, 100000)).toBe('Aucun départ à ± 10 % de 100 km : le plus proche est à 59 km');
    expect(nomsVersants(['Luchon', 'Bossost', 'Luchon'])).toEqual(['Luchon', 'Bossost', 'Luchon (2)']);
  });
});

import { candidatsMontee, departsRecensement, lieuxPresDesCols, nomVersant, type LieuB } from '../outils/bibliotheque/construire';

describe('construction 0.6 : noms, départs de montée, recensement, voisins', () => {
  const lieu = (nom: string, lat: number, lng: number, rang: number, pop = 0, altitude?: number): LieuB => ({ nom, detail: '', lat, lng, rang, pop, altitude });
  const montee = Array.from({ length: 101 }, (_, i) => ({ lat: 42.86 - i * 0.0009, lng: 0.6 })); // 10 km vers le sud
  it('un versant prend le nom de la plus grande localité de sa montée ou près de son pied', () => {
    const lieux = [
      lieu('Salles', 42.861, 0.601, 2),
      lieu('La Duchère', 42.86, 0.6005, 1),
      lieu('Bagnères-de-Luchon', 42.79, 0.605, 3, 2500),
      lieu('Toulouse', 43.6, 1.44, 4, 500000)
    ];
    expect(nomVersant(montee, lieux)).toBe('Bagnères-de-Luchon');
    expect(nomVersant(montee, [lieux[1]])).toBeNull(); // pas de lieu-dit
  });
  it('départs de montée : les 3 plus proches par direction, au moins 150 m plus bas', () => {
    const sommet = { nom: '', detail: '', lat: 45, lng: 6, altitude: 1500 };
    const nord = [1, 2, 3, 4].map((k) => lieu(`N${k}`, 45 + k * 0.02, 6, 2, 0, 600));
    const haut = lieu('Haut', 44.98, 6, 2, 0, 1450);
    const c = candidatsMontee(sommet, [...nord, haut]);
    expect(c.map((l) => l.nom)).toEqual(['N1', 'N2', 'N3']);
  });
  it('recensement : départ retrouvé par son nom près du col, même si c’est un col', () => {
    const galibier = { nom: 'Col du Galibier', lat: 45.064, lng: 6.408, alt: 2642 };
    const rec = [
      { col: 'Col du Galibier', depart: 'Col du Lautaret', altitude: '2642' },
      { col: 'Col du Galibier', depart: 'Saint Michel de Maurienne', altitude: '2642' },
      { col: 'Col de la Madeleine', depart: 'La Chambre', altitude: '1993' }
    ];
    const lieux = [
      { nom: 'Col du Lautaret', detail: 'col', lat: 45.035, lng: 6.404 },
      { nom: 'Saint-Michel-de-Maurienne', detail: '', lat: 45.22, lng: 6.47 },
      { nom: 'Saint-Michel-de-Maurienne', detail: '', lat: 47, lng: 2 }
    ];
    expect(departsRecensement(galibier, rec, lieux).map((l) => l.lat)).toEqual([45.035, 45.22]);
  });
  it('lieux des pays voisins gardés seulement près des cols', () => {
    const cols = [{ lat: 42.77, lng: 0.66 }];
    const l = lieuxPresDesCols([{ lat: 42.78, lng: 0.72 }, { lat: 40.4, lng: -3.7 }], cols);
    expect(l).toEqual([{ lat: 42.78, lng: 0.72 }]);
  });
});

import { debutDeLaPente } from '../src/lib/bibliotheque';
import { plusLoinDansLaMemeVallee } from '../outils/bibliotheque/construire';
describe('pied au début de la vraie pente (spec 0.6, T4)', () => {
  it('saute le fond de vallée presque plat', () => {
    const plat = Array.from({ length: 30 }, (_, i) => 540 + i * 2); // 6 km à 1 %
    const pente = Array.from({ length: 40 }, (_, i) => 600 + i * 14); // 8 km à 7 %
    expect(debutDeLaPente([...plat, ...pente], 200)).toBeGreaterThanOrEqual(20);
    expect(debutDeLaPente(pente, 200)).toBe(0);
  });
  it('un village plus loin dans la même direction qu’un pied connu est sauté', () => {
    const col = { lat: 42.77, lng: 0.66 };
    expect(plusLoinDansLaMemeVallee(col, { lat: 42.9, lng: 0.75 }, { lat: 42.81, lng: 0.7 })).toBe(true);
    expect(plusLoinDansLaMemeVallee(col, { lat: 42.7, lng: 0.66 }, { lat: 42.81, lng: 0.7 })).toBe(false);
  });
});

import { altitudeSurFraction, echantillonsDeVersants } from '../src/lib/preparation';
import { simplifierTrace } from '../src/lib/bibliotheque';
import { idLivre } from '../outils/parcours/livrer';

describe('0.7 : génération depuis les versants, tracés simplifiés, parcours livrés', () => {
  const montee = Array.from({ length: 31 }, (_, i) => ({ lat: 45 + i * 0.0009, lng: 6 })); // 3 km vers le nord
  const autre = Array.from({ length: 21 }, (_, i) => ({ lat: 45.045 - i * 0.0009, lng: 6.0001 })); // pied nord → sommet
  it('altitudes prises sur le profil, sans réseau', () => {
    expect(altitudeSurFraction([1000, 1200, 1300], 0.25)).toBeCloseTo(1100);
    const { echantillons, altitudes } = echantillonsDeVersants([{ trace: montee, profil: [1000, 1300], sens: 'montee' }]);
    expect(echantillons.length).toBeGreaterThan(290);
    expect(altitudes[0]).toBeCloseTo(1000);
    expect(altitudes[altitudes.length - 1]).toBeCloseTo(1300);
  });
  it('montée puis descente : le sommet une seule fois, la descente redescend au pied de l’autre versant', () => {
    const { echantillons, altitudes } = echantillonsDeVersants([
      { trace: montee, profil: [1000, 1300], sens: 'montee' },
      { trace: autre, profil: [1100, 1300], sens: 'descente' }
    ]);
    const iSommet = altitudes.indexOf(Math.max(...altitudes));
    expect(altitudes[iSommet]).toBeCloseTo(1300);
    expect(altitudes[altitudes.length - 1]).toBeCloseTo(1100);
    for (let i = 1; i < echantillons.length; i++) expect(echantillons[i].d).toBeGreaterThan(echantillons[i - 1].d);
    expect(echantillons[echantillons.length - 1].p.lat).toBeCloseTo(45.045, 3);
  });
  it('tracé simplifié pour la carte : une ligne droite se réduit à ses extrémités, un virage reste', () => {
    expect(simplifierTrace(montee)).toHaveLength(2);
    const virage = [...montee, { lat: 45.027, lng: 6.01 }];
    expect(simplifierTrace(virage)).toHaveLength(3);
  });
  it('identifiant d’un parcours livré sans accents', () => {
    expect(idLivre({ col: 'n1', montee: 'Bagnères-de-Luchon', descente: 'Bossòst' })).toBe('livre-n1-bagneres-de-luchon-bossost');
  });
});

import { piedDuVersant, versantPassePlusHaut } from '../src/lib/bibliotheque';
import { nommerVersants } from '../outils/bibliotheque/construire';

describe('retouche 0.7 (Retours 0.7, R2)', () => {
  const rampe = (de: number, n: number, pente: number, pas = 200) => Array.from({ length: n }, (_, i) => de + i * pas * pente);
  it("coupe le détour par une bosse et l'approche douce (Aspin par Arreau)", () => {
    // 4 km de bosse (+250 m), 3 km de descente, 8 km de vallée à 1 %, puis 11 km à 6,6 %
    const bosse = rampe(470, 20, 0.0625);
    const desc = rampe(bosse[19], 15, -0.04);
    const vallee = rampe(desc[14], 40, 0.01);
    const col = rampe(vallee[39], 56, 0.066);
    const alt = [...bosse, ...desc, ...vallee, ...col];
    const k = piedDuVersant(alt, 200);
    expect(k).toBeGreaterThanOrEqual(70); // le pied est au bout de la vallée
    expect(k).toBeLessThanOrEqual(78);
  });
  it('garde une vraie montée intermédiaire (Galibier par le Télégraphe)', () => {
    const tele = rampe(712, 60, 0.07); // 12 km à 7 %
    const desc = rampe(tele[59], 25, -0.03);
    const gali = rampe(desc[24], 90, 0.068);
    expect(piedDuVersant([...tele, ...desc, ...gali], 200)).toBeLessThan(5);
  });
  it("écarte un versant qui passe plus haut que le col", () => {
    const v = (profil: number[]) => ({ profil }) as never;
    expect(versantPassePlusHaut(v([500, 900, 1200, 1100]))).toBe(true);
    expect(versantPassePlusHaut(v([500, 900, 1054, 1021]))).toBe(false); // 33 m : bruit du relief
  });
  it('donne des noms distincts aux versants homonymes', () => {
    const lieu = (nom: string, lat: number, lng: number, rang: number): LieuB => ({ nom, detail: '', lat, lng, rang, pop: 0 });
    const col = { lat: 45, lng: 6 };
    const ligne = (lat0: number, lng0: number) => Array.from({ length: 30 }, (_, i) => ({ lat: lat0 + ((col.lat - lat0) * i) / 29, lng: lng0 + ((col.lng - lng0) * i) / 29 }));
    const a = { v: { depart: '' } as never, trace: ligne(44.95, 6) };
    const b = { v: { depart: '' } as never, trace: ligne(45, 5.95) };
    const lieux = [lieu('Bourg', 44.97, 5.97, 3), lieu('Hameau', 45, 5.97, 1)];
    nommerVersants(col, [a, b], lieux);
    expect((a.v as { depart: string }).depart).toBe('Bourg');
    expect((b.v as { depart: string }).depart).toBe('Bourg par Hameau');
  });
});
